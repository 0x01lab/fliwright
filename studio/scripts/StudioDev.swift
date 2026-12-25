// Only copied into the temporary project used by pnpm studio:dev.
import SwiftUI
import Darwin

@Observable @MainActor
final class StudioDev {
    static let shared = StudioDev()
    private var views = [ObjectIdentifier: (Any) -> AnyView]()

    func render<V: View>(_ view: V, original: () -> AnyView) -> AnyView {
        views[ObjectIdentifier(V.self)]?(view) ?? original()
    }

    func install<V: View>(_ type: V.Type, render: @escaping (V) -> AnyView) {
        views[ObjectIdentifier(type)] = { render($0 as! V) }
    }

    private init() {
        Task {
            for try await path in FileHandle.standardInput.bytes.lines {
                if path == "quit" { NSApplication.shared.terminate(nil); return }
                guard let handle = dlopen(path, RTLD_NOW | RTLD_LOCAL),
                      let symbol = dlsym(handle, "studioApply") else {
                    if let error = dlerror() { print(String(cString: error)) }
                    print("studio-failed")
                    fflush(nil)
                    continue
                }
                // Existing SwiftUI trees can retain closures from older generations.
                unsafeBitCast(symbol, to: (@convention(c) () -> Void).self)()
                print("studio-applied")
                fflush(nil)
            }
        }
    }
}
