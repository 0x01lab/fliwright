import SwiftUI
import XCTest
@testable import StudioApp

@MainActor final class DeviceLogTests: XCTestCase {
    private func page(_ range: ClosedRange<Int>, device: Int = 0) -> DeviceLogPage {
        let lines = range.map { i in
            DeviceLogLine(seq: i, time: 1_700_000_000_000 + i, source: i.isMultiple(of: 100) ? "Error" : "App",
                          text: "device-\(device) row \(i) render frame in 16 ms")
        }
        return DeviceLogPage(startedAt: nil, items: lines, more: false)
    }

    func testRetainsStartupAndOnlyNewestRuntimeRows() {
        let log = DeviceLog(capacity: 3)
        log.updateBoot(.init(startedAt: 1, items: [.init(seq: 1, time: 1, source: "Device", text: "Ready")], more: false), preparation: [])
        log.updateApp(.init(startedAt: nil, items: [.init(seq: 1, time: 2, source: "Launch", text: "Running")], more: false))
        log.updateApp(page(2...4))
        let previous = log.rows
        log.updateApp(page(4...9))
        XCTAssertEqual(log.rows.prefix(3).map(\.text), ["Ready", "Running", "Earlier output expired"])
        XCTAssertEqual(log.rows.dropFirst(3).map(\.text), page(7...9).items.map(\.text))
        XCTAssertEqual(previous.suffix(3).map(\.text), page(2...4).items.map(\.text))
    }

    func testFirstEvictionKeepsSearchIncremental() async throws {
        let log = DeviceLog(capacity: 300)
        log.updateApp(page(1...300))
        log.filter("[Error]")
        try await waitForSearch(log)
        let version = log.rows.generation
        log.updateApp(page(301...400))
        try await waitForSearch(log)
        XCTAssertEqual(log.rows.generation, version)
        XCTAssertEqual(log.rows.map(\.text), [200, 300, 400].map { page($0...$0).items[0].text })
    }

    func testSearchDuringAppendEvictionAndQueryChanges() async throws {
        let log = DeviceLog(capacity: 150)
        log.updateApp(page(1...150))
        log.filter("never")
        log.filter("[eRRoR]")
        log.updateApp(page(151...210))
        try await waitForSearch(log)
        XCTAssertEqual(log.rows.map(\.text), [100, 200].map { page($0...$0).items[0].text })
        let filteredGeneration = log.rows.generation
        log.updateApp(page(211...310))
        try await waitForSearch(log)
        XCTAssertEqual(log.rows.map(\.text), [200, 300].map { page($0...$0).items[0].text })
        XCTAssertEqual(filteredGeneration, log.rows.generation)
        log.filter("no matches")
        log.filter("")
        XCTAssertEqual(log.rows.count, 151)
        XCTAssertTrue(log.rows.last!.formatted.contains("[App] device-0 row 310"))
    }

    private func waitForSearch(_ log: DeviceLog) async throws {
        for _ in 0..<300 where log.filtering { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertFalse(log.filtering)
    }
}

extension DeviceLogTests {
    private func window(_ logs: [DeviceLog]) -> NSWindow {
        let panel = Grid(horizontalSpacing: 12, verticalSpacing: 12) {
            ForEach(0..<(logs.count + 1) / 2, id: \.self) { row in
                GridRow {
                    ForEach((row * 2)..<min(logs.count, row * 2 + 2), id: \.self) { index in
                        DeviceLogContent(log: logs[index], waitingForApp: true, expanded: .constant(false), close: {})
                    }
                }
            }
        }.padding(12)
        let window = NSWindow(contentViewController: NSHostingController(rootView: panel))
        window.setContentSize(logs.count == 1 ? NSSize(width: 460, height: 260) : NSSize(width: 1080, height: 620))
        window.title = "Studio • Log panels"
        window.center()
        window.makeKeyAndOrderFront(nil)
        return window
    }

    private func tables(_ view: NSView) -> [NSTableView] {
        if let table = view as? NSTableView { return [table] }
        return view.subviews.flatMap { tables($0) }
    }

    private func scroll(_ table: NSTableView, to row: Int) throws {
        let scroll = try XCTUnwrap(table.enclosingScrollView)
        table.scrollRowToVisible(row)
        scroll.layoutSubtreeIfNeeded()
        NotificationCenter.default.post(name: NSScrollView.didLiveScrollNotification, object: scroll)
    }

    func testAppendToSmallTableAndFollowEndOfOversizedRow() async throws {
        let log = DeviceLog()
        let host = window([log])
        defer { host.orderOut(nil) }
        try await Task.sleep(for: .milliseconds(150))
        let table = try XCTUnwrap(tables(try XCTUnwrap(host.contentView)).first)
        log.updateApp(page(1...6))
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertEqual(table.numberOfRows, 6)
        let first = try XCTUnwrap(table.view(atColumn: 0, row: 0, makeIfNecessary: false))
        log.updateApp(page(7...8))
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertTrue(table.view(atColumn: 0, row: 0, makeIfNecessary: false) === first)
        log.updateApp(.init(startedAt: nil, items: [.init(seq: 9, time: 1, source: "Error", text: String(repeating: "x", count: 3500))], more: false))
        try await Task.sleep(for: .milliseconds(250))
        XCTAssertEqual(table.numberOfRows, 9)
        XCTAssertGreaterThan(table.rect(ofRow: 8).height, table.visibleRect.height)
        XCTAssertGreaterThanOrEqual(table.visibleRect.maxY, table.rect(ofRow: 8).maxY - 2)
    }

    func testVirtualTableWrapsAndPreservesPositionWhenPaused() async throws {
        let log = DeviceLog(capacity: 1000)
        log.updateApp(page(1...1000))
        let host = window([log])
        defer { host.orderOut(nil) }
        try await Task.sleep(for: .milliseconds(250))
        let table = try XCTUnwrap(tables(try XCTUnwrap(host.contentView)).first)
        XCTAssertEqual(table.numberOfRows, 1000)
        XCTAssertGreaterThanOrEqual(table.visibleRect.maxY, table.rect(ofRow: 999).maxY - 2)
        try scroll(table, to: 500)
        try await Task.sleep(for: .milliseconds(100))
        let before = table.rows(in: table.visibleRect).location
        XCTAssertLessThan(before, 900)
        log.updateApp(page(1001...1050))
        try await Task.sleep(for: .milliseconds(200))
        let after = table.rows(in: table.visibleRect).location
        XCTAssertEqual(after, before - 50 + 1, accuracy: 1)
        log.updateApp(page(1051...1100))
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertEqual(table.rows(in: table.visibleRect).location, after - 50, accuracy: 1)
        try scroll(table, to: table.numberOfRows - 1)
        try await Task.sleep(for: .milliseconds(100))
        log.updateApp(.init(startedAt: nil, items: [.init(seq: 1101, time: 1, source: "Error", text: String(repeating: "long line ", count: 24))], more: false))
        try await Task.sleep(for: .milliseconds(250))
        let last = table.numberOfRows - 1
        XCTAssertGreaterThan(table.rect(ofRow: last).height, table.rowHeight * 2)
        XCTAssertGreaterThanOrEqual(table.visibleRect.maxY, table.rect(ofRow: last).maxY - 2)
        XCTAssertNil(table.view(atColumn: 0, row: 501, makeIfNecessary: false))
        let label = try XCTUnwrap((table.view(atColumn: 0, row: last, makeIfNecessary: false) as? NSTableCellView)?.textField)
        XCTAssertTrue(label.isSelectable)
        let height = table.rect(ofRow: last).height
        host.setContentSize(NSSize(width: 320, height: 300))
        try await Task.sleep(for: .milliseconds(250))
        XCTAssertGreaterThan(table.rect(ofRow: last).height, height)
        XCTAssertGreaterThanOrEqual(table.visibleRect.maxY, table.rect(ofRow: last).maxY - 2)
        log.filter("long line")
        try await waitForSearch(log)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(table.numberOfRows, 1)
        log.filter("")
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(table.numberOfRows, 1001)
    }
}

extension DeviceLogTests {
    // Opt in with TEST_RUNNER_STUDIO_LOG_STRESS=1. Exercise real, visible AppKit tables,
    // independent of RPC throughput and the smaller production history limit.
    func testFourLivePanels() async throws {
        guard ProcessInfo.processInfo.environment["STUDIO_LOG_STRESS"] != nil else {
            throw XCTSkip("Set STUDIO_LOG_STRESS to exercise four 100k-row log panels.")
        }
        let logs = (0..<4).map { _ in DeviceLog(capacity: 100_000) }
        var usage = rusage()
        getrusage(RUSAGE_SELF, &usage)
        let base = usage.ru_maxrss
        for (device, log) in logs.enumerated() {
            for start in stride(from: 1, through: 100_000, by: 256) {
                log.updateApp(page(start...min(start + 255, 100_000), device: device))
            }
        }
        let host = window(logs)
        defer { host.orderOut(nil) }
        try await Task.sleep(for: .milliseconds(500))
        let content = try XCTUnwrap(host.contentView)
        let grids = tables(content)
        XCTAssertEqual(grids.count, 4)
        XCTAssertTrue(grids.allSatisfy { $0.numberOfRows == 100_000 })
        var peakCells = 0
        func inspect() {
            for grid in grids {
                var cells = 0
                grid.enumerateAvailableRowViews { _, _ in cells += 1 }
                peakCells = max(peakCells, cells)
            }
        }
        inspect()
        for target in [0, 50_000, 99_999] {
            for grid in grids { try scroll(grid, to: target) }
            try await Task.sleep(for: .milliseconds(150))
            for grid in grids { XCTAssertTrue(NSLocationInRange(target, grid.rows(in: grid.visibleRect))) }
            inspect()
        }
        if let seconds = ProcessInfo.processInfo.environment["STUDIO_LIVE_PREVIEW_SECONDS"].flatMap(Int.init) {
            try await Task.sleep(for: .seconds(seconds))
        }
        let started = CACurrentMediaTime()
        for log in logs { log.filter("[error]") }
        for log in logs { try await waitForSearch(log) }
        print("LogBench four searches including debounce ms \((CACurrentMediaTime() - started) * 1000)")
        XCTAssertTrue(logs.allSatisfy { $0.rows.count == 1_000 })
        let filteredStart = CACurrentMediaTime()
        for (device, log) in logs.enumerated() { log.updateApp(page(100_001...100_100, device: device)) }
        for log in logs { try await waitForSearch(log) }
        print("LogBench incremental filtered batch including first eviction ms \((CACurrentMediaTime() - filteredStart) * 1000)")
        for log in logs {
            XCTAssertEqual(log.rows.count, 1_000)
            XCTAssertTrue(log.rows.last!.text.contains("row 100100 "))
            log.filter("")
        }
        try await Task.sleep(for: .milliseconds(300))
        var writes = [Double](), delays = [Double]()
        let origin = ContinuousClock.now
        for tick in 0..<100 {
            let due = origin.advanced(by: .milliseconds(tick * 100))
            try await Task.sleep(until: due, clock: .continuous)
            let start = 100_101 + tick * 100
            let batch = (0..<4).map { page(start...(start + 99), device: $0) }
            let before = CACurrentMediaTime()
            for (log, data) in zip(logs, batch) { log.updateApp(data) }
            writes.append((CACurrentMediaTime() - before) * 1000)
            // Measure delivery to a visible cell, including SwiftUI scheduling and AppKit layout.
            while CACurrentMediaTime() - before < 0.5 {
                try await Task.sleep(for: .milliseconds(2))
                if grids.allSatisfy({ grid in
                    let cell = grid.view(atColumn: 0, row: 100_000, makeIfNecessary: false) as? NSTableCellView
                    return cell?.textField?.stringValue.contains("row \(start + 99) ") == true
                }) { break }
            }
            delays.append((CACurrentMediaTime() - before) * 1000)
            inspect()
        }
        getrusage(RUSAGE_SELF, &usage)
        print("LogBench 4 x 100000 + 4 x 10000 in \(origin.duration(to: .now)) peak live rows/table \(peakCells) maxRSS delta MiB \((usage.ru_maxrss - base) / 1048576)")
        print("LogBench 400-row write ms median/p95 \(writes.sorted()[49])/\(writes.sorted()[94]) delivery ms median/p95/max \(delays.sorted()[49])/\(delays.sorted()[94])/\(delays.max()!)")
        XCTAssertGreaterThan(peakCells, 0)
        XCTAssertLessThan(peakCells, 100)
        XCTAssertLessThan(delays.sorted()[94], 100)
        for (device, log) in logs.enumerated() {
            XCTAssertEqual(log.rows.count, 100_001)
            XCTAssertTrue(log.rows.last!.text.hasPrefix("device-\(device) row 110100 "))
        }
        for grid in grids {
            XCTAssertGreaterThanOrEqual(grid.visibleRect.maxY, grid.rect(ofRow: 100_000).maxY - 2)
        }
    }
}

extension DeviceLogTests {
    func testClearKeepsNewOutputAcrossSearchAndReopening() async throws {
        let mark = DeviceLog.ClearPoint()
        let log = DeviceLog(clearPoint: mark)
        let other = DeviceLog()
        let boot = DeviceLogPage(startedAt: 1, items: [.init(seq: 1, time: 2, source: "Device", text: "Boot")], more: false)
        let prep = DeviceLogLine(seq: 1, time: 1, source: "Studio", text: "Check")
        log.updateBoot(boot, preparation: [prep])
        log.updateApp(page(1...100))
        other.updateApp(page(1...100))
        log.filter("[Error]")
        log.clear(at: 1_700_000_000_120)
        XCTAssertFalse(log.hasOutput)
        XCTAssertTrue(log.rows.isEmpty)
        XCTAssertEqual(other.rows.count, 100)
        log.updateBoot(boot, preparation: [prep])
        log.updateApp(page(101...200))
        try await waitForSearch(log)
        XCTAssertEqual(log.rows.map(\.text), page(200...200).items.map(\.text))
        log.filter("")
        XCTAssertEqual(log.rows.count, 80)
        let reopened = DeviceLog(clearPoint: mark)
        reopened.updateBoot(boot, preparation: [prep])
        reopened.updateApp(page(1...200))
        XCTAssertEqual(reopened.rows.map(\.text), log.rows.map(\.text))
        reopened.clear(at: 1_700_000_000_210)
        reopened.updateBoot(.init(startedAt: 1_700_000_000_220, items: [
            .init(seq: 1, time: 1_700_000_000_222, source: "Device", text: "Boot again")], more: false), preparation: [])
        XCTAssertEqual(reopened.rows.map(\.text), ["Boot again"])
    }

    func testANSIOverridesSeverityAndPlainTextSurvivesCopyAndFilter() async throws {
        let data = Data(#"""
        {"items":[
          {"seq":1,"time":1000,"source":"Error","text":"📱 OK now","styles":[
            {"start":3,"length":2,"foreground":66051,"background":16711680,"bold":true},
            {"start":999,"length":3,"foreground":1}]},
          {"seq":2,"time":1001,"source":"stdout","text":"W/Flutter: slow frame"},
          {"seq":3,"time":1002,"source":"App","text":"[ERROR] invalid input"},
          {"seq":4,"time":1003,"source":"Launch","text":"Running"},
          {"seq":5,"time":1004,"source":"App","text":"0 errors"},
          {"seq":6,"time":1005,"source":"Flutter","text":"Build completed in 5s","styles":[
            {"start":0,"length":5,"foreground":2036948,"bold":true},
            {"start":6,"length":9,"foreground":1346900,"underline":true}]}
        ],"more":false}
        """#.utf8)
        let log = DeviceLog()
        log.updateApp(try JSONDecoder().decode(DeviceLogPage.self, from: data))
        let host = window([log])
        defer { host.orderOut(nil) }
        try await Task.sleep(for: .milliseconds(250))
        let table = try XCTUnwrap(tables(try XCTUnwrap(host.contentView)).first)
        func attributes(_ index: Int, _ word: String) throws -> [NSAttributedString.Key: Any] {
            let cell = try XCTUnwrap(table.view(atColumn: 0, row: index, makeIfNecessary: true) as? NSTableCellView)
            let text = try XCTUnwrap(cell.textField?.attributedStringValue)
            let range = try XCTUnwrap(text.string.range(of: word))
            return text.attributes(at: NSRange(range, in: text.string).location, effectiveRange: nil)
        }
        let ok = try attributes(0, "OK")
        XCTAssertEqual(ok[.foregroundColor] as? NSColor, NSColor(srgbRed: 1/255, green: 2/255, blue: 3/255, alpha: 1))
        XCTAssertEqual(ok[.backgroundColor] as? NSColor, NSColor(srgbRed: 1, green: 0, blue: 0, alpha: 1))
        XCTAssertTrue(try XCTUnwrap(ok[.font] as? NSFont).fontDescriptor.symbolicTraits.contains(.bold))
        XCTAssertEqual(try attributes(0, "now")[.foregroundColor] as? NSColor, .systemRed)
        XCTAssertEqual(try attributes(1, "slow")[.foregroundColor] as? NSColor, .systemOrange)
        XCTAssertEqual(try attributes(2, "invalid")[.foregroundColor] as? NSColor, .systemRed)
        XCTAssertEqual(try attributes(3, "Running")[.foregroundColor] as? NSColor, .systemGreen)
        XCTAssertEqual(try attributes(4, "errors")[.foregroundColor] as? NSColor, .labelColor)
        XCTAssertEqual(try attributes(5, "completed")[.underlineStyle] as? Int, NSUnderlineStyle.single.rawValue)
        log.filter("OK now")
        try await waitForSearch(log)
        XCTAssertEqual(log.rows.count, 1)
        XCTAssertTrue(log.rows.first!.formatted.hasSuffix("[Error] 📱 OK now"))
        if let seconds = ProcessInfo.processInfo.environment["STUDIO_LIVE_PREVIEW_SECONDS"].flatMap(Int.init) {
            log.filter("")
            try await Task.sleep(for: .seconds(seconds))
        }
        log.clear()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(table.numberOfRows, 0)
    }
}
