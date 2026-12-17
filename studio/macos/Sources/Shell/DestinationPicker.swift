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
    let shell: ProjectShell
    let runtime: ProjectRuntime?
    let manage: () -> Void
    @State private var presented = false
    @State private var query = ""
    @State private var multiple = false
    @State private var draft: [String] = []
    @State private var highlighted: String?
    @FocusState private var searching: Bool

    private var inventory: [LocalDevice] {
        runtime?.browser.devices ?? shell.devices.map {
            LocalDevice(id: $0, name: $0, platform: $0.contains("Pixel") ? "android" : "ios",
                        state: "online", kind: "simulator", osVersion: nil)
        }
    }
    private var groups: [(String, [LocalDevice])] {
        LocalDevice.groups(inventory, recent: runtime?.browser.recentDevices ?? [], filter: query)
    }
    private var selection: [String] { runtime?.browser.deviceIDs ?? [shell.device].compactMap { $0 } }
    private var title: String {
        if selection.count > 1 { return "\(selection.count) devices" }
        if let device = inventory.first(where: { $0.id == selection.first }) { return device.name }
        if let runtime { return runtime.browser.endpoint.isEmpty ? "Choose Device" : "VM Service" }
        return "Offline"
    }

    var body: some View {
        Button {
            query = ""
            draft = selection
            multiple = draft.count > 1
            highlighted = draft.first
            presented = true
        } label: {
            HStack(spacing: 6) {
                Image(systemName: selection.count > 1 ? "rectangle.stack" : inventory.first { $0.id == selection.first }?.symbol ?? "iphone")
                Text(title).lineLimit(1).truncationMode(.middle)
                Image(systemName: "chevron.down").font(.caption2)
            }.frame(maxWidth: 210)
        }
        .disabled(runtime == nil && shell.devices.isEmpty || runtime?.browser.recording == true || runtime?.browser.running != nil)
        .popover(isPresented: $presented, arrowEdge: .bottom) { menu }
        .help(runtime == nil ? "Offline preview" : "Choose a run destination")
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
            if let runtime, !runtime.online || !runtime.trusted {
                Text(runtime.online ? "Trust the project to discover devices." : "Reconnect to discover devices.")
            } else if groups.isEmpty {
                Text(runtime?.browser.scanning == true ? "Scanning…" : "No matching devices").foregroundStyle(.secondary).padding()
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
            if let runtime {
                if let warning = runtime.browser.deviceWarning {
                    Text(warning).font(.caption).foregroundStyle(.secondary).lineLimit(3).help(warning)
                }
                Divider()
                HStack {
                    if multiple {
                        Text("\(draft.count) selected · Run in order").font(.caption)
                        Spacer()
                        Button("Cancel") { presented = false }
                        Button("Done") { apply() }.studioGlass(prominent: true)
                            .disabled(draft.isEmpty || !draft.allSatisfy { id in inventory.contains { $0.id == id && $0.available } })
                    } else {
                        Button("Manage…") { presented = false; manage() }
                        Button("Refresh", systemImage: "arrow.clockwise") { Task { await runtime.browser.scanDevices(runtime) } }
                            .labelStyle(.iconOnly).disabled(runtime.browser.scanning || !runtime.online || !runtime.trusted)
                        Spacer()
                        Button("Select Multiple") { multiple = true; searching = true }.disabled(groups.isEmpty)
                    }
                }
            } else { Text("Offline preview").font(.caption).foregroundStyle(.secondary) }
        }
        .padding(12).frame(width: 402).studioGlass()
        .task {
            searching = true
            if let runtime { await runtime.browser.scanDevices(runtime) }
            draft = selection
            resetHighlight()
        }
        .onChange(of: query) { resetHighlight() }
        .onExitCommand { presented = false }
    }

    private func row(_ device: LocalDevice) -> some View {
        let active = device.id == highlighted
        return HStack(spacing: 7) {
            Image(systemName: "checkmark").opacity(draft.contains(device.id) ? 1 : 0).frame(width: 14)
            Image(systemName: device.symbol).frame(width: 16)
            Text(device.name).lineLimit(1).truncationMode(.middle)
            Spacer()
            Text(device.available ? device.system : device.state).font(.callout)
                .foregroundStyle(active ? Color.white.opacity(0.9) : Color.secondary)
        }
        .padding(.horizontal, 10).frame(height: 30)
        .foregroundStyle(active ? Color.white : device.available ? Color.primary : Color.secondary)
        .background(active ? Color.accentColor : .clear, in: RoundedRectangle(cornerRadius: 7))
        .contentShape(Rectangle()).onTapGesture { choose(device.id) }
        .onHover { if $0 && device.available { highlighted = device.id } }
        .help(device.available ? device.id : "Start or connect the device, then refresh.")
        .accessibilityElement(children: .combine).accessibilityAddTraits(draft.contains(device.id) ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { choose(device.id) }.disabled(!device.available)
    }

    private var choices: [String] { groups.flatMap(\.1).filter(\.available).map(\.id) }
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
        if let runtime { runtime.browser.selectDevices(draft) } else { shell.device = draft.first }
        presented = false
    }
}
