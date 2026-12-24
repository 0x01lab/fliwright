import SwiftUI

extension View {
    @ViewBuilder func studioGlass(prominent: Bool = false) -> some View {
        if #available(macOS 26, *) {
            if prominent { buttonStyle(.glassProminent) } else { buttonStyle(.glass) }
        } else {
            if prominent { buttonStyle(.borderedProminent) } else { buttonStyle(.bordered) }
        }
    }
}

extension LocalDevice {
    var family: String {
        if kind == "physical" { return "Devices" }
        return platform == "android" ? "Android Emulators" : "iOS Simulators"
    }
    var symbol: String {
        if platform == "android" { return "smartphone" }
        return name.contains("iPad") ? "ipad" : "iphone"
    }
    var available: Bool { state == "online" && !id.hasPrefix("avd:") }
    var system: String { [platform == "ios" ? "iOS" : "Android", osVersion].compactMap { $0 }.joined(separator: " ") }

    static func groups(_ inventory: [Self], recent: [String], filter: String) -> [(String, [Self])] {
        let query = filter.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = inventory.filter { device in
            query.isEmpty || [device.name, device.id, device.system, device.family, device.state]
                .joined(separator: " ").localizedCaseInsensitiveContains(query)
        }
        let latest = query.isEmpty ? recent.compactMap { id in matches.first { $0.id == id } } : []
        let others = matches.filter { !latest.contains($0) }
        return ([("Recent", latest)] + ["Devices", "iOS Simulators", "Android Emulators"].map { group in
            (group, others.filter { $0.family == group })
        }).filter { !$0.1.isEmpty }
    }
}

struct DestinationPicker: View {
    let browser: ResourceBrowser
    let runtime: ProjectRuntime?
    let manage: () -> Void
    let preview: (LocalDevice) -> Void
    let sessionSettings: () -> Void
    var allowsMultiple = false
    @State private var presented = false
    @State private var query = ""
    @State private var multiple = false
    @State private var draft: [String] = []
    @State private var highlighted: String?
    @FocusState private var searching: Bool

    private var inventory: [LocalDevice] { browser.devices }
    private var groups: [(String, [LocalDevice])] {
        LocalDevice.groups(inventory, recent: browser.recentDevices, filter: query)
    }
    private var selection: [String] { browser.deviceIDs }
    private var currentDevice: LocalDevice? { runtime?.currentDevice ?? browser.selectedDevice }
    private var title: String {
        if let currentDevice { return currentDevice.name }
        if !selection.isEmpty { return browser.scanning ? "Finding device…" : "Device unavailable" }
        if let app = runtime?.observation.app { return "Shared · \(app.name)" }
        if runtime != nil { return "Shared Session" }
        return browser.scanning ? "Finding Simulators…" : "Choose Simulator"
    }

    var body: some View {
        Button {
            query = ""
            draft = selection
            multiple = allowsMultiple && draft.count > 1
            highlighted = draft.first
            presented = true
        } label: {
            HStack(spacing: 6) {
                Image(systemName: currentDevice?.symbol ?? "iphone")
                Text(title).lineLimit(1).truncationMode(.middle)
                Image(systemName: "chevron.down").font(.caption2)
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: 226, minHeight: 26)
            .contentShape(Rectangle())
        }
        .disabled(browser.recording || browser.preparation != nil)
        .popover(isPresented: $presented, arrowEdge: .bottom) { menu }
        .accessibilityLabel("Run destination")
        .accessibilityValue(title)
        .accessibilityIdentifier("project-device-picker")
        .help(runtime == nil ? "Choose a simulator from Fliwright Server" : "Choose a run destination")
    }

    private var menu: some View {
        VStack(spacing: 8) {
            HStack {
                Image(systemName: "line.3.horizontal.decrease.circle").foregroundStyle(.secondary)
                TextField("Filter devices", text: $query).textFieldStyle(.plain).focused($searching)
                    .onSubmit { if let highlighted { choose(highlighted) } }
                    .onKeyPress(.downArrow) { move(1); return .handled }
                    .onKeyPress(.upArrow) { move(-1); return .handled }
            }.padding(9).background(.quaternary, in: Capsule())
            if let runtime, !runtime.online {
                Text("Reconnect to discover devices.")
            } else if groups.isEmpty {
                if browser.scanning {
                    Text("Scanning…").foregroundStyle(.secondary).padding()
                } else if !inventory.isEmpty {
                    Text("No matching devices").foregroundStyle(.secondary).padding()
                } else if browser.deviceWarning == nil {
                    Text("No devices found").foregroundStyle(.secondary).padding()
                }
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 2) {
                            ForEach(groups, id: \.0) { group in
                                Text(group.0).font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                                    .padding(.leading, 12).padding(.top, 7)
                                ForEach(group.1) { device in row(device).id(device.id) }
                            }
                        }
                    }.frame(maxHeight: 408)
                    .onChange(of: highlighted) { _, id in if let id { proxy.scrollTo(id) } }
                }
            }
            if let warning = browser.deviceWarning {
                Text(warning).font(.caption).foregroundStyle(.secondary).lineLimit(3).help(warning)
            }
            Divider()
            if !multiple, let device = currentDevice, SimulatorCapture(device) != nil {
                Button("View \(device.name)", systemImage: "iphone") {
                    presented = false
                    preview(device)
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack {
                Button("Manage…") { presented = false; manage() }
                    .help("Manage local simulators and emulators")
                if let runtime {
                    if multiple {
                        Text("\(draft.count) selected · Run in order").font(.caption)
                        Spacer()
                        Button("Cancel") { presented = false }
                        Button("Done") { apply() }.studioGlass(prominent: true)
                            .disabled(draft.isEmpty || !draft.allSatisfy { id in inventory.contains { $0.id == id && selectable($0) } })
                    } else {
                        Button("Session…") { presented = false; sessionSettings() }
                        refresh.disabled(!runtime.online)
                        Spacer()
                        if allowsMultiple {
                            Button("Select Multiple") { multiple = true; searching = true }.disabled(groups.isEmpty)
                        }
                    }
                } else {
                    Text("Fliwright Server").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    refresh
                }
            }
        }
        .padding(12).frame(width: 402).studioGlass()
        .task {
            searching = true
            await browser.scanDevices(runtime)
            draft = selection
            resetHighlight()
        }
        .onChange(of: query) { resetHighlight() }
        .onChange(of: inventory) { resetHighlight() }
        .onChange(of: selection) { if !multiple { draft = selection; resetHighlight() } }
        .onExitCommand { presented = false }
    }

    private var refresh: some View {
        Button("Refresh", systemImage: "arrow.clockwise") { Task { await browser.scanDevices(runtime, refresh: true) } }
            .labelStyle(.iconOnly).disabled(browser.scanning).help("Refresh devices from Fliwright Server")
    }

    private func row(_ device: LocalDevice) -> some View {
        let active = device.id == highlighted
        let enabled = selectable(device)
        return HStack(spacing: 7) {
            Image(systemName: "checkmark").opacity(draft.contains(device.id) ? 1 : 0).frame(width: 14)
            Image(systemName: device.symbol).frame(width: 16)
            Text(device.name).lineLimit(1).truncationMode(.middle)
            Spacer()
            Text(device.statusLabel).font(.callout)
                .foregroundStyle(active ? Color.white.opacity(0.9) : Color.secondary)
        }
        .padding(.horizontal, 10).frame(height: 30)
        .foregroundStyle(active ? Color.white : enabled ? Color.primary : Color.secondary)
        .background(active ? Color.accentColor : .clear, in: RoundedRectangle(cornerRadius: 7))
        .contentShape(Rectangle()).onTapGesture { choose(device.id) }
        .onHover { if $0 && enabled { highlighted = device.id } }
        .help(enabled ? device.id : "Start or connect the device, then refresh.")
        .accessibilityElement(children: .combine).accessibilityAddTraits(draft.contains(device.id) ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { choose(device.id) }.disabled(!enabled)
    }

    private func selectable(_ device: LocalDevice) -> Bool {
        runtime == nil ? device.available : device.testDestination
    }
    private var choices: [String] { groups.flatMap(\.1).filter { selectable($0) }.map(\.id) }
    private func resetHighlight() { highlighted = choices.first(where: draft.contains) ?? choices.first }
    private func move(_ step: Int) {
        let ids = choices
        guard !ids.isEmpty else { return }
        let index = ids.firstIndex(of: highlighted ?? "") ?? 0
        highlighted = ids[(index + step + ids.count) % ids.count]
    }
    private func choose(_ id: String) {
        guard choices.contains(id) else { return }
        if multiple {
            if draft.contains(id) { draft.removeAll { $0 == id } } else { draft.append(id) }
            searching = true
        } else { draft = [id]; apply() }
    }
    private func apply() {
        browser.selectDevices(draft)
        presented = false
    }
}
