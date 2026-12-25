import SwiftUI

struct DeviceLogTable: NSViewRepresentable {
    let rows: DeviceLogRows
    @Binding var following: Bool

    func makeNSView(context: Context) -> LogScrollView { LogScrollView(frame: .zero) }

    func updateNSView(_ view: LogScrollView, context: Context) {
        view.update(rows, following: $following)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView: LogScrollView, context: Context) -> CGSize? {
        proposal.replacingUnspecifiedDimensions(by: .zero)
    }
}

final class LogScrollView: NSScrollView, NSTableViewDataSource, NSTableViewDelegate {
    private let table = NSTableView()
    private let cellID = NSUserInterfaceItemIdentifier("log")
    private let font = NSFont.monospacedSystemFont(ofSize: NSFont.preferredFont(forTextStyle: .caption1).pointSize, weight: .regular)
    private var rows = DeviceLogRows()
    private var following = Binding.constant(true)
    private var pendingScroll: Task<Void, Never>?
    private var lastSize: CGSize = .zero

    override init(frame: NSRect) {
        super.init(frame: frame)
        drawsBackground = false
        hasVerticalScroller = true
        autohidesScrollers = true
        table.style = .plain
        table.backgroundColor = .clear
        table.headerView = nil
        table.selectionHighlightStyle = .none
        table.intercellSpacing = NSSize(width: 0, height: 3)
        table.rowHeight = ceil(font.ascender - font.descender + font.leading)
        table.usesAutomaticRowHeights = true
        let column = NSTableColumn(identifier: cellID)
        column.resizingMask = .autoresizingMask
        column.minWidth = 1
        table.addTableColumn(column)
        table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
        table.dataSource = self
        table.delegate = self
        documentView = table
        table.setAccessibilityLabel("Logs")
        NotificationCenter.default.addObserver(self, selector: #selector(userScrolled),
                                               name: NSScrollView.didLiveScrollNotification, object: self)
    }

    required init?(coder: NSCoder) { fatalError("Programmatic view") }

    override func layout() {
        super.layout()
        guard lastSize != contentSize else { return }
        lastSize = contentSize
        if following.wrappedValue { scrollToLatest() }
    }

    @objc private func userScrolled() {
        pendingScroll?.cancel()
        guard !rows.isEmpty else { return }
        following.wrappedValue = table.rect(ofRow: rows.count - 1).maxY - table.visibleRect.maxY < 6
    }

    private func scrollToLatest() {
        pendingScroll?.cancel()
        guard !rows.isEmpty else { return }
        pendingScroll = Task { [weak self] in
            guard let self, !Task.isCancelled, following.wrappedValue, !rows.isEmpty else { return }
            let last = rows.count - 1
            table.scrollRowToVisible(last)
            // Automatic heights settle after the wrapped cells for this viewport are laid out.
            table.layoutSubtreeIfNeeded()
            let bottom = table.rect(ofRow: last).maxY
            if bottom > table.visibleRect.maxY {
                table.scroll(NSPoint(x: 0, y: bottom - table.visibleRect.height))
            }
        }
    }

    func update(_ next: DeviceLogRows, following: Binding<Bool>) {
        self.following = following
        let reset = rows.generation != next.generation || rows.prefixCount != next.prefixCount
        let changed = reset || rows.count != next.count || rows.last?.id != next.last?.id ||
            (rows.count > rows.prefixCount && rows[rows.prefixCount].id != next[next.prefixCount].id)
        guard changed else {
            if following.wrappedValue && !rows.isEmpty { scrollToLatest() }
            return
        }
        let top = table.rows(in: table.visibleRect).location
        let anchor = !following.wrappedValue && rows.indices.contains(top) && top >= rows.prefixCount ? rows[top].id : nil
        let offset = anchor == nil ? 0 : table.visibleRect.minY - table.rect(ofRow: top).minY
        let old = rows
        rows = next
        if reset {
            table.reloadData()
        } else {
            let prefix = old.prefixCount
            let removed = next.count > prefix ? old.tailIndex(atLeast: next[prefix].id) - prefix : old.count - prefix
            if removed == 0 {
                // AppKit retains visible cells for append-only batches.
                table.noteNumberOfRowsChanged()
            } else {
                table.beginUpdates()
                table.removeRows(at: IndexSet(integersIn: prefix..<(prefix + removed)), withAnimation: [])
                table.insertRows(at: IndexSet(integersIn: (old.count - removed)..<next.count), withAnimation: [])
                table.endUpdates()
            }
        }
        if following.wrappedValue { scrollToLatest() }
        else if let anchor {
            let index = next.tailIndex(atLeast: anchor)
            if index < next.count {
                table.scroll(NSPoint(x: 0, y: table.rect(ofRow: index).minY + offset))
            }
        }
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }
    func tableView(_ tableView: NSTableView, shouldSelectRow row: Int) -> Bool { false }

    func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row index: Int) -> NSView? {
        let cell: NSTableCellView
        if let reused = table.makeView(withIdentifier: cellID, owner: self) as? NSTableCellView {
            cell = reused
        } else {
            cell = NSTableCellView()
            cell.identifier = cellID
            let label = NSTextField(wrappingLabelWithString: "")
            label.font = font
            label.isSelectable = true
            label.lineBreakMode = .byCharWrapping
            label.translatesAutoresizingMaskIntoConstraints = false
            cell.addSubview(label)
            cell.textField = label
            NSLayoutConstraint.activate([
                label.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 8),
                label.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -8),
                label.topAnchor.constraint(equalTo: cell.topAnchor),
                label.bottomAnchor.constraint(equalTo: cell.bottomAnchor)
            ])
        }
        let row = rows[index]
        let value = NSMutableAttributedString(string: row.timestamp + "  ",
                                              attributes: [.font: font, .foregroundColor: NSColor.secondaryLabelColor])
        value.append(NSAttributedString(string: row.source + "  ", attributes: [.font: font, .foregroundColor: row.sourceColor]))
        value.append(row.attributedMessage(font: font))
        cell.textField?.attributedStringValue = value
        return cell
    }
}

// Style only visible cells. Keep the searchable/copyable message as plain text.
@MainActor private extension DeviceLog.Row {
    var sourceColor: NSColor {
        switch source {
        case "Error": .systemRed
        case "Warning", "stderr": .systemOrange
        case "Launch", "Flutter": .systemBlue
        case "App": .systemIndigo
        case "Device", "Emulator", "simctl", "Studio": .systemTeal
        default: .secondaryLabelColor
        }
    }

    private var messageColor: NSColor {
        if source == "Error" { return .systemRed }
        if source == "Warning" { return .systemOrange }
        if source == "Log" { return .secondaryLabelColor }
        if source == "Launch" && (text == "Running" || text.hasSuffix(" completed")) { return .systemGreen }
        // Android may wrap the app's own level in an I/flutter (pid): prefix.
        let prefix = text.prefix(120).uppercased()
        let unwrapped = prefix.replacing(/^\s*(?:[IDV]\/FLUTTER\s*\(\s*\d+\)|FLUTTER)\s*:\s*/, with: "")
        let level = unwrapped.split(whereSeparator: { $0.isWhitespace || "[]:/()".contains($0) }).first
        switch level {
        case "E", "F", "ERR", "ERROR", "FATAL", "EXCEPTION", "FAILED": return .systemRed
        case "W", "WARN", "WARNING": return .systemOrange
        case "SUCCESS", "PASSED": return .systemGreen
        case "D", "V", "DEBUG", "VERBOSE", "TRACE": return .secondaryLabelColor
        default: return .labelColor
        }
    }

    func attributedMessage(font: NSFont) -> NSAttributedString {
        let message = NSMutableAttributedString(string: text, attributes: [.font: font, .foregroundColor: messageColor])
        for style in styles ?? [] {
            guard style.start >= 0, style.length > 0, style.start <= message.length,
                  style.length <= message.length - style.start else { continue }
            let range = NSRange(location: style.start, length: style.length)
            guard Range(range, in: text) != nil else { continue }
            if let foreground = Self.color(style.foreground) { message.addAttribute(.foregroundColor, value: foreground, range: range) }
            if let background = Self.color(style.background) { message.addAttribute(.backgroundColor, value: background, range: range) }
            if style.bold == true { message.addAttribute(.font, value: NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask), range: range) }
            if style.underline == true { message.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: range) }
        }
        return message
    }

    private static func color(_ rgb: Int?) -> NSColor? {
        guard let rgb, (0...0xffffff).contains(rgb) else { return nil }
        return NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                       blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
}
