import SwiftUI

struct ActionContext: Equatable {
    let selection: SelectionIntent
    let requestID: String?
    let device: String?
}

struct MapAction {
    let id: String
    let title: String
    let icon: String
    let placement: ActionDescriptor.Placement
    let availability: @MainActor (ActionContext) -> ActionDescriptor.Availability
    let perform: @MainActor (ActionContext) -> String?

    static func preview(_ id: String, _ title: String, _ icon: String, for kind: SelectionIntent.Kind,
                        placement: ActionDescriptor.Placement = .nearby, purpose: String) -> Self {
        Self(id: id, title: title, icon: icon, placement: placement,
             availability: { $0.selection.kind == kind ? .enabled : .hidden },
             perform: { _ in "Offline preview · \(purpose)" })
    }

    static let offline: [Self] = [
        .preview("replay", "Run from here", "play", for: .surface,
                 purpose: "Replay a recorded path and verify this screen before continuing."),
        .preview("explore", "Continue exploring", "sparkle", for: .surface,
                 purpose: "Choose a scenario and explore from this screen."),
        .preview("flow", "Create Flow", "point.3.connected.trianglepath.dotted", for: .surface,
                 purpose: "Start a Flow draft from this screen."),
        .preview("tests", "Find related tests", "diamond", for: .surface, placement: .more,
                 purpose: "Find tests that visit this screen."),
        MapAction(id: "live", title: "Open device", icon: "iphone", placement: .more,
                  availability: { context in
                      context.selection.kind == .surface ? .disabled(reason: "Connect a live device first") : .hidden
                  }, perform: { _ in nil }),
        .preview("edge", "Inspect transition", "arrow.right", for: .transition, purpose: "Review the recorded action."),
        .preview("path", "Replay path", "play", for: .path, purpose: "Replay these transitions in order."),
        .preview("compare", "Compare selection", "square.on.square", for: .multiple,
                 purpose: "Compare the selected objects and their evidence.")
    ]
}

extension ProjectShell {
    var context: ActionContext {
        ActionContext(selection: selection, requestID: request?.requestId, device: browser.deviceID)
    }

    var availableActions: [ActionDescriptor] {
        guard resource == .map else { return [] }
        return actions.compactMap { action in
            let availability = action.availability(context)
            guard availability != .hidden else { return nil }
            return ActionDescriptor(id: action.id, title: action.title, icon: action.icon,
                                    placement: action.placement, availability: availability)
        }
    }

    func dispatch(_ id: String, in expected: ActionContext) {
        guard resource == .map, expected == context,
              let action = actions.first(where: { $0.id == id }),
              action.availability(expected) == .enabled else { return }
        notice = action.perform(expected)
    }
}

extension ActionDescriptor {
    var hint: String {
        if case .disabled(let reason) = availability { return "\(title) — \(reason)" }
        return title
    }
}

struct ActionItems: View {
    let shell: ProjectShell
    let items: [ActionDescriptor]
    let context: ActionContext
    var shortcuts = false

    var body: some View {
        ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
            Button(item.hint, systemImage: item.icon) { shell.dispatch(item.id, in: context) }
                .disabled(item.availability != .enabled)
                .keyboardShortcut(shortcuts && index < 9 ? KeyboardShortcut(KeyEquivalent(Character(String(index + 1))),
                                                                            modifiers: [.option, .command]) : nil)
        }
    }
}

extension ProjectShell {
    func installMapCommands(on canvas: any ContextMenuCanvas) {
        canvas.menuForHit = { [weak self] hit in self?.contextMenu(for: hit) }
        actions += [
            MapAction(id: "details", title: "Show details", icon: "sidebar.right", placement: .more,
                      availability: { [weak self] context in
                          context.selection.kind == .none || self?.inspectorVisible == true ? .hidden : .enabled
                      }, perform: { [weak self] _ in self?.showInspector(); return nil }),
            MapAction(id: "focus", title: "Zoom to selection", icon: "scope", placement: .more,
                      availability: { $0.selection.kind == .none ? .hidden : .enabled },
                      perform: { [weak canvas] _ in canvas?.perform(.focusSelection); return nil }),
            MapAction(id: "copy-ids", title: "Copy selection IDs", icon: "doc.on.doc", placement: .more,
                      availability: { $0.selection.kind == .none ? .hidden : .enabled },
                      perform: { context in
                          let pasteboard = NSPasteboard.general
                          pasteboard.clearContents()
                          pasteboard.setString(context.selection.ids.joined(separator: "\n"), forType: .string)
                          return nil
                      }),
            MapAction(id: "fit", title: "Fit map", icon: "viewfinder", placement: .more,
                      availability: { _ in .enabled },
                      perform: { [weak self] _ in self?.fitMap(); return nil })
        ]
    }

    private func contextMenu(for hit: SelectionIntent) -> NSMenu? {
        guard resource == .map, hit.isValid(in: snapshot) else { return nil }
        let preservesSelection = (selection.kind == .multiple || selection.kind == .path)
            && hit.ids.first.map(selection.ids.contains) == true
        if hit.kind != .none && !preservesSelection { select(hit, reveal: false) }
        let frozen = context
        let menu = NSMenu()
        menu.autoenablesItems = false
        let items = availableActions.filter { hit.kind != .none || $0.id == "fit" }
        let firstMapCommand = items.first { $0.id == "details" || $0.id == "focus" }
        for item in items {
            if item.id == firstMapCommand?.id && !menu.items.isEmpty { menu.addItem(.separator()) }
            let command = MapMenuItem(title: item.hint, action: #selector(MapMenuItem.invoke), keyEquivalent: "")
            command.identifier = NSUserInterfaceItemIdentifier(item.id)
            command.image = NSImage(systemSymbolName: item.icon, accessibilityDescription: item.title)
            command.target = command
            command.isEnabled = item.availability == .enabled
            command.run = { [weak self] in self?.dispatch(item.id, in: frozen) }
            menu.addItem(command)
        }
        return menu.items.isEmpty ? nil : menu
    }
}

private final class MapMenuItem: NSMenuItem {
    var run: (() -> Void)?
    @objc func invoke() { run?() }
}
