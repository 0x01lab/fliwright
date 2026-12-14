import SwiftUI

struct ProjectWindow: View {
    @Bindable var shell: ProjectShell

    var body: some View {
        NavigationSplitView {
            sidebar
                .navigationSplitViewColumnWidth(min: 205, ideal: 235, max: 380)
        } detail: {
            workspace
                .navigationTitle(shell.project.name)
                .navigationSubtitle(shell.project.branch)
                .toolbar {
                    ToolbarItem(placement: .principal) {
                        Picker("Device", selection: $shell.device) {
                            Text("No device").tag(String?.none)
                            ForEach(shell.devices, id: \.self) { device in
                                Text(device).tag(Optional(device))
                            }
                        }
                        .pickerStyle(.menu).labelsHidden().help("Preview device · Offline")
                    }
                    ToolbarItem {
                        Menu("Resources", systemImage: "square.grid.2x2") {
                            Picker("Resources", selection: $shell.resource) {
                                ForEach(Resource.allCases) { resource in
                                    Label(resource.rawValue, systemImage: resource.icon).tag(resource)
                                }
                            }.pickerStyle(.inline)
                        }
                    }
                }
                .inspector(isPresented: inspectorPresented) {
                    if shell.resource == .map && shell.selection.kind != .none {
                        Inspector(shell: shell)
                            .inspectorColumnWidth(min: 240, ideal: 280, max: 460)
                    }
                }
        }
        .frame(minWidth: 680, minHeight: 490)
        .preferredColorScheme(.dark)
        .task(id: shell.request?.requestId) {
            if let request = shell.request { await shell.inspect(request) }
        }
    }

    private var inspectorPresented: Binding<Bool> {
        Binding(get: { shell.resource == .map && shell.selection.kind != .none }, set: { presented in
            if !presented && shell.resource == .map { shell.select(shell.snapshot.selection(.none)) }
        })
    }

    private var sidebar: some View {
        VStack {
            Picker("Resources", selection: $shell.resource) {
                ForEach(Resource.allCases) { resource in
                    Label(resource.rawValue, systemImage: resource.icon).tag(resource).help(resource.rawValue)
                }
            }
            .labelsHidden().labelStyle(.iconOnly).pickerStyle(.segmented)
            .padding(.horizontal).padding(.top, 8)
            if shell.resource == .map {
                AppMapNavigator(shell: shell)
            } else {
                List {
                    Section(shell.resource.rawValue) {
                        Button("App Map", systemImage: "arrow.backward") { shell.resource = .map }
                    }
                }.listStyle(.sidebar)
            }
        }
    }

    @ViewBuilder private var workspace: some View {
        if shell.resource == .map {
            CanvasHost(canvas: shell.canvas)
                .overlay(alignment: .topLeading) {
                    let page = shell.selectedPage ?? shell.snapshot.surfaces.first
                    Text("App Map  /  \(page.map(shell.project.group) ?? shell.project.name)")
                        .lineLimit(1).padding().allowsHitTesting(false)
                }
                .overlay(alignment: .bottomLeading) {
                    if !shell.snapshot.surfaces.isEmpty { ZoomControls(shell: shell).padding() }
                }
                .overlay {
                    if shell.snapshot.surfaces.isEmpty {
                        ContentUnavailableView("No recorded pages", systemImage: "map")
                    } else {
                        GeometryReader { space in
                            SelectionTools(shell: shell, size: space.size)
                        }
                    }
                }
                .onAppear { if shell.viewport == nil { shell.canvas.perform(.fit) } }
                .onGeometryChange(for: CGSize.self, of: \.size) { _ in shell.canvasResized() }
        } else {
            ContentUnavailableView {
                Label(shell.resource.rawValue, systemImage: shell.resource.icon)
            } description: {
                Text("Unavailable in the offline map preview.")
            } actions: {
                Button("Return to App Map") { shell.resource = .map }.keyboardShortcut(.cancelAction)
            }
        }
    }

}

private struct ZoomControls: View {
    let shell: ProjectShell

    var body: some View {
        HStack {
            ControlGroup {
                Button("Zoom out", systemImage: "minus") { shell.canvas.perform(.zoomBy(0.8)) }
                    .help("Zoom out").keyboardShortcut("-")
                Button("Zoom in", systemImage: "plus") { shell.canvas.perform(.zoomBy(1.25)) }
                    .help("Zoom in").keyboardShortcut("=")
                Button("Fit map", systemImage: "viewfinder") { shell.fitMap() }
                    .help("Fit map").keyboardShortcut("0")
            }.labelStyle(.iconOnly)
            Text("\(shell.zoomPercent, format: .number)%").monospacedDigit().foregroundStyle(.secondary)
        }
    }
}

private struct CanvasHost: NSViewRepresentable {
    let canvas: any CanvasSurface
    func makeNSView(context: Context) -> NSView { canvas.view }
    func updateNSView(_ view: NSView, context: Context) {}
}
