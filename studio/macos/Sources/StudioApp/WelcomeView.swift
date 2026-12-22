import SwiftUI

struct WindowRegistration: NSViewRepresentable {
    let register: (NSWindow) -> Void
    final class Reader: NSView {
        var register: ((NSWindow) -> Void)?
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            Task { @MainActor [weak self] in
                if let window = self?.window { self?.register?(window) }
            }
        }
    }
    func makeNSView(context: Context) -> Reader {
        let view = Reader()
        view.register = register
        return view
    }
    func updateNSView(_ view: Reader, context: Context) { view.register = register }
}

struct WelcomeView: View {
    let projects: ProjectWindows
    let delegate: StudioDelegate
    var findNode: @Sendable () throws -> URL = { try NodeRuntime.resolve() }
    @Environment(\.openWindow) private var openWindow
    @Environment(\.colorScheme) private var scheme
    @State private var selection: UUID?
    @State private var nodeIssue: String?
    @State private var checkID = 0
    @State private var checking = false

    private var accent: Color {
        scheme == .dark ? Color(red: 0, green: 0.75, blue: 0.65) : Color(red: 0, green: 0.47, blue: 0.43)
    }

    var body: some View {
        VStack(spacing: 0) {
            if projects.library.entries.isEmpty {
                introduction
            } else {
                recentProjects
            }
            if let warning = projects.warning {
                Label(warning, systemImage: "folder.badge.questionmark")
                    .font(.callout).lineLimit(2).truncationMode(.middle).help(warning)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 32).padding(.vertical, 10)
            }
            if let nodeIssue { nodeNotice(nodeIssue) }
        }
        .frame(width: 700, height: 440)
        .background(Color(nsColor: .textBackgroundColor).ignoresSafeArea())
        .task(id: checkID) {
            checking = true
            let result = await Task.detached(operation: findNode).result
            guard !Task.isCancelled else { return }
            checking = false
            switch result {
            case .success: nodeIssue = nil
            case .failure(let error): nodeIssue = (error as? NodeRuntime.Unavailable)?.title ?? error.localizedDescription
            }
        }
        .background(WindowRegistration { window in projects.start(window, launch: openWindow, delegate: delegate) })
    }

    private var logo: Image {
        Image(nsImage: NSImage(named: "Fliwright") ?? NSApp.applicationIconImage)
    }

    private var introduction: some View {
        VStack(spacing: 0) {
            logo
                .resizable().frame(width: 96, height: 96).accessibilityHidden(true)
                .background(mapArtwork)
            Text("Fliwright Studio")
                .font(.system(size: 32, weight: .bold)).tracking(-0.8)
                .padding(.top, 16)
            Text("Open a folder to start testing your Flutter app.")
                .font(.system(size: 14)).foregroundStyle(.secondary).padding(.top, 7)
            openButton.padding(.top, 28)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var mapArtwork: some View {
        ZStack {
            CanvasBackdrop().opacity(0.65)
            LinearGradient(colors: [.cyan, .mint, .green], startPoint: .leading, endPoint: .trailing)
                .opacity(0.12)
        }
        .frame(width: 760, height: 320)
        .mask(Ellipse().fill(.radialGradient(colors: [.black, .clear], center: .center, startRadius: 25, endRadius: 160))
            .frame(width: 320).scaleEffect(x: 2.35, y: 1))
        .allowsHitTesting(false).accessibilityHidden(true)
    }

    private var openButton: some View {
        Button { projects.choose() } label: {
            HStack(spacing: 9) {
                Image(systemName: "folder").accessibilityHidden(true)
                Text("Open Project…").fontWeight(.semibold)
                Text("⌘O").font(.callout).opacity(0.85).padding(.leading, 12).accessibilityHidden(true)
            }
            .font(.system(size: 14))
            .padding(.horizontal, 20).padding(.vertical, 11)
            .foregroundStyle(scheme == .dark ? Color.black : Color.white)
            .background(accent, in: .rect(cornerRadius: 10))
            .contentShape(.rect(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("welcome.open")
    }

    private func nodeNotice(_ title: String) -> some View {
        HStack(spacing: 14) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.title2).foregroundStyle(.orange).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline).lineLimit(1).truncationMode(.middle)
                Text("Install Node.js 24 LTS to run tests.").font(.callout).foregroundStyle(.secondary)
            }
            .help("Supported versions: 22.12–22.x, 24.x and 26 or later.")
            Spacer()
            if let url = URL(string: "https://nodejs.org/en/download") {
                Link(destination: url) {
                    HStack(spacing: 4) {
                        Text("Get Node.js")
                        Image(systemName: "arrow.up.right").font(.caption).accessibilityHidden(true)
                    }
                }.tint(accent)
            }
            Button(checking ? "Checking…" : "Check again") { checkID += 1 }
                .disabled(checking).accessibilityIdentifier("welcome.retry")
        }
        .padding(.horizontal, 28).padding(.vertical, 18)
        .background(.primary.opacity(0.035))
    }

    private var recentProjects: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                logo.resizable().frame(width: 44, height: 44).accessibilityHidden(true)
                Text("Fliwright Studio").font(.system(size: 23, weight: .bold)).tracking(-0.5)
                Spacer()
                openButton
            }
            .padding(.horizontal, 32).padding(.top, 36)
            Text("Recent Projects").font(.headline).foregroundStyle(.secondary)
                .padding(.horizontal, 34).padding(.top, 28).padding(.bottom, 8)
                .accessibilityIdentifier("welcome.recents")
            List(projects.library.entries, selection: $selection) { entry in
                projectRow(entry)
            }
            .listStyle(.inset).scrollContentBackground(.hidden)
            .padding(.horizontal, 20).padding(.bottom, 12)
            .contextMenu(forSelectionType: UUID.self) { _ in } primaryAction: { ids in
                if let entry = projects.library.entries.first(where: { ids.contains($0.id) }) { projects.open(entry) }
            }
        }
    }

    private func projectRow(_ entry: ProjectLibrary.Entry) -> some View {
        let available = entry.available
        return HStack(spacing: 14) {
            Image(systemName: available ? "folder.fill" : "folder.badge.questionmark")
                .font(.title).foregroundStyle(available ? accent : Color.secondary).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(entry.url.lastPathComponent).font(.headline).lineLimit(1).truncationMode(.middle)
                Text((entry.path as NSString).abbreviatingWithTildeInPath)
                    .font(.callout).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
            }
            Spacer()
            if !available { Text("Double-click to locate").font(.callout).foregroundStyle(.secondary) }
        }
        .padding(.vertical, 7).contentShape(Rectangle()).help(entry.path)
        .contextMenu {
            Button("Open") { projects.open(entry) }.disabled(!available)
            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([entry.url]) }.disabled(!available)
            if !available { Button("Locate…") { projects.choose(replacing: entry.id) } }
            Divider()
            Button("Remove from Recents") { projects.remove(entry) }.disabled(projects.instances[entry.path] != nil)
        }
    }
}
