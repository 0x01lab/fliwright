import SwiftUI

struct MapWorkspace: View {
    let shell: ProjectShell
    var runtime: ProjectRuntime?
    @State private var stackDetails = false

    var body: some View {
        let layout = stackDetails ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
        layout {
            mapCanvas
            if shell.inspectorVisible {
                Divider()
                Inspector(shell: shell)
                    .frame(width: stackDetails ? nil : 296, height: stackDetails ? 230 : nil)
                    .background(.regularMaterial)
            }
        }
        .onGeometryChange(for: Bool.self, of: { $0.size.width < 560 }) { stackDetails = $0 }
        .onExitCommand { shell.escape() }
    }

    private var mapCanvas: some View {
        CanvasHost(canvas: shell.canvas)
            .overlay(alignment: .bottomLeading) {
                HStack(spacing: 8) {
                    if !shell.snapshot.surfaces.isEmpty { ZoomControls(shell: shell) }
                    if let runtime, runtime.trusted, let list = runtime.notebooks {
                        Menu {
                            ForEach(runtime.browser.devices) { device in
                                Button(device.name + " · " + (device.osVersion ?? device.platform)) {
                                    Task { await runtime.perform { try await runtime.pinCaptureDevice(device) } }
                                }.disabled(device.id == list.captureProfile?.deviceId || (!device.available && device.canBoot != true))
                            }
                            Divider()
                            Button("Refresh devices") { Task { await runtime.browser.scanDevices(runtime, refresh: true) } }
                        } label: {
                            Label(list.captureProfile?.label ?? "Capture device", systemImage: "camera")
                        }
                        .fixedSize().help("Capture device for this project's map")
                        .task { if runtime.browser.devices.isEmpty { await runtime.browser.scanDevices(runtime) } }
                    }
                }.padding(14)
            }
            .overlay {
                if shell.snapshot.surfaces.isEmpty {
                    ContentUnavailableView {
                        Label("No recorded pages", systemImage: "map")
                    } actions: {
                        if runtime != nil { Button("Generate map with Codex") { shell.resource = .explore } }
                    }
                }
            }
            .ignoresSafeArea(.container, edges: .top)
            .onAppear { if shell.viewport == nil { shell.canvas.perform(.fit) } }
            .onGeometryChange(for: CGSize.self, of: \.size) { _ in shell.canvasResized() }
            .safeAreaInset(edge: .top) {
                if !shell.inspectorVisible, let notice = shell.notice {
                    HStack {
                        Text(notice)
                        Spacer()
                        Button("Dismiss", systemImage: "xmark") { shell.notice = nil }
                            .labelStyle(.iconOnly).keyboardShortcut(.cancelAction)
                    }.padding(10).background(.bar)
                }
            }
    }
}

private struct CanvasHost: NSViewRepresentable {
    let canvas: any CanvasSurface
    func makeNSView(context: Context) -> NSView { canvas.view }
    func updateNSView(_ view: NSView, context: Context) {}
}
