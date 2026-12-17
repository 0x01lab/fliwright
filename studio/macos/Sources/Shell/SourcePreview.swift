import AppKit
import CodeEditLanguages
import CodeEditSourceEditor
import SwiftUI

struct SourcePreview: View {
    let document: AssetDocument
    let path: String
    let selectedLine: Int?
    @Environment(\.colorScheme) private var colorScheme
    @State private var editorState = SourceEditorState()
    @State private var navigation = SourcePreviewNavigation()

    var body: some View {
        VStack(spacing: 8) {
            Divider()
            SourceEditor(
                .constant(document.source),
                language: language,
                configuration: Self.configuration(colorScheme: colorScheme),
                state: $editorState,
                coordinators: [navigation]
            )
            .onChange(of: selectedLine, initial: true) { navigation.selectLine(selectedLine) }
            HStack {
                Text("Read-only").foregroundStyle(.secondary)
                Spacer()
                Button("Find in source", systemImage: "magnifyingglass") {
                    editorState.findPanelVisible = true
                }
                .keyboardShortcut("f")
            }
        }
    }

    var language: CodeLanguage { CodeLanguage.detectLanguageFrom(url: URL(filePath: path)) }

    static func configuration(colorScheme: ColorScheme) -> SourceEditorConfiguration {
        let theme = theme(dark: colorScheme == .dark)
        return SourceEditorConfiguration(
            appearance: .init(theme: theme, font: .monospacedSystemFont(ofSize: NSFont.systemFontSize, weight: .regular), wrapLines: false),
            // CodeEdit uses this unit for fold depth. Count raw indentation regardless of the file's indent width.
            behavior: .init(isEditable: false, indentOption: .spaces(count: 1)),
            peripherals: .init(showMinimap: false)
        )
    }

    private static func theme(dark: Bool) -> EditorTheme {
        func style(light: Int, darkColor: Int) -> EditorTheme.Attribute {
            let rgb = dark ? darkColor : light
            return .init(color: NSColor(
                srgbRed: CGFloat(rgb >> 16) / 255,
                green: CGFloat((rgb >> 8) & 0xff) / 255,
                blue: CGFloat(rgb & 0xff) / 255,
                alpha: 1
            ))
        }
        let text = EditorTheme.Attribute(color: .textColor)
        let keyword = style(light: 0x6B2AA6, darkColor: 0xD7AAFF)
        let name = style(light: 0x174A88, darkColor: 0x92C4FC)
        let number = style(light: 0x0E6245, darkColor: 0xABD6A0)
        let string = style(light: 0xA31515, darkColor: 0xF5A993)
        // CodeEdit reads the background's brightness directly, which requires a concrete RGB color.
        let background = style(light: 0xFFFFFF, darkColor: 0x1E1E1E).color
        return EditorTheme(
            text: text, insertionPoint: .textColor, invisibles: .init(color: .tertiaryLabelColor),
            background: background, lineHighlight: .clear, selection: .selectedTextBackgroundColor,
            keywords: keyword, commands: name, types: name, attributes: name, variables: name,
            values: number, numbers: number, strings: string, characters: string,
            comments: .init(color: .secondaryLabelColor)
        )
    }
}

@MainActor
final class SourcePreviewNavigation: @preconcurrency TextViewCoordinator {
    private weak var controller: TextViewController?
    private var line: Int?

    func prepareCoordinator(controller: TextViewController) {
        self.controller = controller
    }

    func controllerDidAppear(controller: TextViewController) {
        DispatchQueue.main.async { [weak self] in self?.revealLine() }
    }

    func selectLine(_ line: Int?) {
        self.line = line
        DispatchQueue.main.async { [weak self] in self?.revealLine() }
    }

    private func revealLine() {
        guard let controller, controller.viewIfLoaded?.window != nil, let line else { return }
        let position = CursorPosition(line: line, column: 1)
        controller.setCursorPositions([position], scrollToVisible: true)
    }

    func textViewDidChangeSelection(controller: TextViewController, newPositions: [CursorPosition]) {
        guard let range = newPositions.first?.range, range.length > 0 else { return }
        let manager = controller.textView.layoutManager.attachments
        let covering = manager.getAttachmentsOverlapping(range).filter { attachment in
            attachment.range != range && NSIntersectionRange(attachment.range, range) == range
        }
        // The editor's Find panel selects matches. Reveal a match hidden by any enclosing folds.
        for attachment in covering {
            _ = attachment.attachment.attachmentAction()
            manager.remove(atOffset: attachment.range.location)
        }
    }
}
