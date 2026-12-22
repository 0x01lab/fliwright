import SwiftUI

struct SimulatorManager: View {
    let browser: ResourceBrowser
    let runtime: ProjectRuntime?
    @Environment(\.dismiss) private var dismiss
    @State private var server = ServerConnection()
    @State private var simulators: [LocalDevice] = []
    @State private var loading = true
    @State private var warning: String?
    @State private var query = ""
    @State private var selected: Set<LocalDevice> = []
    @State private var review: [LocalDevice] = []
    @State private var switching: String?
    @State private var deleting = false
    @State private var result: String?

    private var devices: [LocalDevice] {
        simulators.sorted {
            $0.name == $1.name ? $0.id < $1.id : $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }
    }

    private var busy: Bool {
        switching != nil || loading || browser.running != nil || browser.recording || runtime?.busy == true ||
            runtime?.task?.active == true || runtime?.online == false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if review.isEmpty {
                HStack {
                    Text("Manage Simulators").font(.title2.bold())
                    Spacer()
                    TextField("Filter by name, ID or system", text: $query)
                        .textFieldStyle(.roundedBorder).frame(maxWidth: 230)
                    if loading && switching == nil { ProgressView().controlSize(.small) }
                    Button("Refresh", systemImage: "arrow.clockwise") {
                        Task { await refresh() }
                    }.labelStyle(.iconOnly).help("Refresh simulators").disabled(busy)
                }
            } else {
                Text("Review Deletion").font(.title2.bold())
                if review.contains(where: { $0.removal?.kind == "delete" }) {
                    Text("Deleting a simulator permanently removes its apps and data from this Mac. This cannot be undone.")
                }
                if review.contains(where: { $0.removal?.kind == "unregister" }) {
                    Text("For missing emulators, the server keeps a backup of the registration file in the AVD folder.")
                }
            }
            inventory
            if let warning {
                Text(warning).foregroundStyle(.secondary).lineLimit(2).help(warning)
            }
            if let result {
                ScrollView {
                    Text(result).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                }.frame(maxHeight: 72)
            }
            HStack {
                if review.isEmpty {
                    Button("Delete Selected…", systemImage: "trash") {
                        result = nil
                        review = devices.filter(selected.contains)
                    }.disabled(busy || selected.isEmpty)
                    if !selected.isEmpty {
                        Text("\(selected.count) selected").foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Done") { dismiss() }.keyboardShortcut(.cancelAction).disabled(switching != nil)
                } else if deleting {
                    ProgressView().controlSize(.small)
                    Text("Checking and removing selected devices…")
                } else {
                    Button("Cancel") { review = [] }.keyboardShortcut(.cancelAction)
                    Spacer()
                    Button("Delete (\(review.count))", role: .destructive, action: confirm)
                        .disabled(busy)
                }
            }
        }
        .padding(20).frame(width: 640, height: 460)
        .interactiveDismissDisabled(deleting || switching != nil)
        .task { await refresh() }
        .onDisappear { server.close() }
    }

    private var inventory: some View {
        let groups = LocalDevice.groups(review.isEmpty ? devices : review, recent: [], filter: review.isEmpty ? query : "")
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(groups, id: \.0) { group in
                    Text(group.0)
                        .font(.subheadline.bold())
                        .foregroundStyle(.secondary)
                        .accessibilityAddTraits(.isHeader)
                        .padding(.vertical, 8)
                    ForEach(group.1) { device in
                        HStack(spacing: 10) {
                            if review.isEmpty {
                                Toggle("Select \(device.name), \(device.id)", isOn: Binding(
                                    get: { selected.contains(device) },
                                    set: { checked in
                                        if checked { selected.insert(device) } else { selected.remove(device) }
                                    }
                                ))
                                .labelsHidden().toggleStyle(.checkbox)
                                .disabled(switching != nil || device.removal == nil || (!selected.contains(device) && selected.count >= 100))
                            }
                            Image(systemName: device.symbol).foregroundStyle(.secondary).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(device.name).fontWeight(.medium)
                                Text(device.id).font(.caption.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
                            }
                            Spacer()
                            Text(device.system).foregroundStyle(.secondary)
                            if review.isEmpty {
                                powerControl(device)
                            }
                        }
                        .padding(.vertical, 7)
                    }
                }
            }
            .padding(.horizontal, 8)
        }
        .overlay {
            if groups.isEmpty {
                if loading { ProgressView() }
                else if query.isEmpty { ContentUnavailableView("No simulators found", systemImage: "iphone") }
                else { ContentUnavailableView.search(text: query) }
            }
        }
    }

    @ViewBuilder private func powerControl(_ device: LocalDevice) -> some View {
        if switching == device.id {
            ProgressView()
                .controlSize(.small)
                .frame(width: 28, height: 28)
                .accessibilityLabel(device.canBoot == true ? "Starting \(device.name)" : "Stopping \(device.name)")
        } else if device.canBoot == true || device.canShutdown == true {
            let boot = device.canBoot == true
            let action = boot ? Text("Boot \(device.name)") : Text("Shut down \(device.name)")
            Button {
                changePower(device)
            } label: {
                Label {
                    action
                } icon: {
                    Image(systemName: boot ? "play.fill" : "power")
                }
                .labelStyle(.iconOnly)
                .frame(width: 28, height: 28)
                .background(.quaternary, in: Circle())
                .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .help(action)
        } else {
            Text(device.removal?.kind == "unregister" ? "Missing entry" : device.state.capitalized)
                .foregroundStyle(.secondary)
        }
    }

    private static func openSimulator(_ app: URL, arguments: [String]) async throws {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.arguments = arguments
        _ = try await NSWorkspace.shared.openApplication(at: app, configuration: configuration)
    }

    static func boot(_ device: LocalDevice, using server: ServerConnection,
                     open: (URL, [String]) async throws -> Void = openSimulator) async throws {
        try await server.bootSimulator(device)
        guard device.platform == "ios" else { return }
        do {
            let directory = try await SimulatorCapture.developerDirectory()
            let app = URL(filePath: directory).appending(path: "Applications/Simulator.app")
            try await open(app, ["-CurrentDeviceUDID", device.id])
        } catch {
            throw HostFailure("Device started, but Studio could not open Simulator. \(error.localizedDescription)")
        }
    }

    private func changePower(_ device: LocalDevice) {
        guard !busy else { return }
        switching = device.id
        result = nil
        Task {
            defer { switching = nil }
            do {
                if device.canBoot == true { try await Self.boot(device, using: server) }
                else { try await server.shutdownSimulator(device) }
            } catch {
                let message = switch error.localizedDescription {
                case "SERVER_BUSY": "Another simulator operation is in progress."
                case "SIMULATOR_CHANGED": "The device changed. Review the refreshed list."
                case "SIMULATOR_TOOL_MISSING": "Install the required Xcode or Android SDK tools."
                case "SIMULATOR_POWER_TIMEOUT": "Timed out waiting for the device. Refresh to check its status."
                case "SIMULATOR_TOOL_FAILED": "The operation failed. Check the device in Xcode or Android Studio."
                default: error.localizedDescription
                }
                result = "\(device.name) · \(message)"
            }
            await refresh()
            await browser.scanDevices(runtime, refresh: true)
        }
    }

    private func refresh() async {
        loading = true
        defer { loading = false }
        do {
            server.close()
            try await server.start(environment: runtime?.environment ?? [:], simulatorsOnly: true)
            guard server.supportsSimulatorDeletion, server.supportsSimulatorPower else {
                throw HostFailure("Restart Fliwright Server with the latest version to manage simulators.")
            }
            let inventory = try await server.listSimulators(refresh: true)
            simulators = inventory.devices.filter { $0.kind == "simulator" }
            selected.formIntersection(simulators)
            warning = inventory.diagnostics.isEmpty ? nil : inventory.diagnostics.map { "\($0.source) · \($0.code)" }.joined(separator: "\n")
        } catch {
            simulators = []
            selected.removeAll()
            warning = error.localizedDescription
        }
    }

    private func confirm() {
        guard !busy, !deleting, !review.isEmpty else { return }
        deleting = true
        Task {
            do {
                let response = try await server.deleteSimulators(review)
                let failures = zip(review, response.results).compactMap { device, outcome in
                    outcome.removed ? nil : "\(device.name) · \(device.id)\n\(outcome.explanation)"
                }
                let count = review.count - failures.count
                result = (["Removed \(count) of \(review.count)."] + failures).joined(separator: "\n\n")
            } catch {
                result = "Could not verify deletion. Check the refreshed list.\n\(error.localizedDescription)"
            }
            selected.removeAll()
            await refresh()
            await browser.scanDevices(runtime, refresh: true)
            review = []
            deleting = false
        }
    }
}
