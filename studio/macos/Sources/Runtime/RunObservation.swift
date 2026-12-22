import SwiftUI

extension ObservedRun {
    func previewDevice(in devices: [LocalDevice]) -> LocalDevice? {
        guard active, let deviceId else { return nil }
        return SimulatorCapture.targets(devices, selection: [deviceId]).first
    }
}

@MainActor @Observable
final class RunObservation {
    private(set) var app: ServerConnection.SharedApp?
    @ObservationIgnored private var appPoll: Task<Void, Never>?
    private(set) var runs: [ObservedRun] = []
    private(set) var result: ObservedRun?
    var activeRuns: [ObservedRun] { runs.filter(\.active) }
    var current: ObservedRun? { runs.first(where: \.active) ?? result }
    private(set) var issue: String?
    @ObservationIgnored private weak var connection: ServerConnection?
    @ObservationIgnored private var poll: Task<Void, Never>?
    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private var subscriptions: [String: ServerConnection.RunSubscription] = [:]
    @ObservationIgnored private var dirty = Set<String>()
    @ObservationIgnored private var listed = false
    @ObservationIgnored private var discover = false
    @ObservationIgnored private var pending = false
    @ObservationIgnored private var generation = UUID()

    func start(_ connection: ServerConnection, onConnect: @escaping (String) -> Void) {
        stop()
        self.connection = connection
        appPoll = Task { [weak self, weak connection] in
            while let connection, !Task.isCancelled {
                do {
                    let app = try await connection.syncSharedApp()
                    guard !Task.isCancelled, self?.connection === connection else { return }
                    if self?.app != app {
                        self?.app = app
                        if let app { onConnect(app.id) }
                    }
                } catch { if Task.isCancelled { return } }
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
            }
        }
        connection.observationEvent = { [weak self] id, task, run, seq in
            guard let self, let row = self.runs.first(where: { $0.taskId == task && $0.runId == run }),
                  self.subscriptions[row.id]?.id == id, row.seq < seq else { return }
            self.dirty.insert(row.id)
            self.schedule(list: false)
        }
        refresh()
        poll = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
                guard let self else { return }
                self.refresh()
            }
        }
    }

    func stop() {
        generation = UUID()
        appPoll?.cancel()
        appPoll = nil
        app = nil
        connection?.observationEvent = nil
        connection = nil
        poll?.cancel()
        work?.cancel()
        poll = nil
        work = nil
        subscriptions = [:]
        dirty = []
        listed = false
        runs = []
        result = nil
        issue = nil
        pending = false
        discover = false
    }

    func history(_ run: ObservedRun) async throws -> ObservedRun {
        guard let connection else { throw HostFailure("Reconnect to load test steps.") }
        let snapshot = try await connection.runSnapshot(run)
        guard self.connection === connection, snapshot.id == run.id else { throw HostFailure("Run changed.") }
        return snapshot
    }

    func refresh() { schedule(list: true) }

    private func schedule(list: Bool) {
        guard let connection else { return }
        discover = discover || list
        pending = true
        guard work == nil else { return }
        let token = generation
        work = Task { [weak self] in
            guard let self else { return }
            defer { if token == self.generation { self.work = nil } }
            while token == self.generation, self.pending {
                self.pending = false
                let list = self.discover
                self.discover = false
                do {
                    try await self.reconcile(connection, list: list)
                    try Task.checkCancellation()
                    if token == self.generation { self.issue = nil }
                } catch {
                    guard token == self.generation else { return }
                    self.issue = (error as? HostFailure)?.reason == "INVALID_INPUT"
                        ? "This server does not support run observation. Check that Studio and the CLI use the same version."
                        : error.localizedDescription
                }
            }
        }
    }

    // Opening a project never selects an old report. Keep the last result seen here.
    func update(_ rows: [ObservedRun]) {
        if runs == rows {
            listed = true
            return
        }
        if listed {
            let previous = Dictionary(uniqueKeysWithValues: runs.map { ($0.id, $0.active) })
            if let finished = rows.first(where: { !$0.active && previous[$0.id] != false }) {
                result = finished
            }
        }
        listed = true
        runs = rows
    }

    private func reconcile(_ host: ServerConnection, list: Bool) async throws {
        var changed = dirty
        dirty.removeAll()
        var rows = runs
        if list {
            let latest = try await host.listObservedRuns()
            try Task.checkCancellation()
            let old = Dictionary(uniqueKeysWithValues: runs.map { ($0.id, $0) })
            rows = latest.map { row in
                if let cached = old[row.id], cached.seq >= row.seq { return cached }
                changed.insert(row.id)
                return row
            }
        }
        var failure: Error?
        for index in rows.indices {
            let row = rows[index]
            guard row.active || subscriptions[row.id] != nil else { continue }
            do {
                let snapshot: ObservedRun
                if let existing = subscriptions[row.id], host.valid(existing) {
                    guard changed.contains(row.id) else { continue }
                    snapshot = try await host.runSnapshot(row)
                } else {
                    guard row.active else { continue }
                    let (subscription, baseline) = try await host.subscribeRun(row)
                    if Task.isCancelled { await host.unsubscribeRun(subscription); throw CancellationError() }
                    subscriptions[row.id] = subscription
                    snapshot = baseline
                }
                if row.id == snapshot.id, snapshot.seq >= row.seq {
                    rows[index] = snapshot
                    rows[index].created = row.created
                }
            } catch {
                try Task.checkCancellation()
                dirty.insert(row.id)
                failure = error
            }
        }
        try Task.checkCancellation()
        update(rows)
        let live = Set(activeRuns.map(\.id))
        for (id, subscription) in subscriptions where !live.contains(id) || !host.valid(subscription) {
            subscriptions[id] = nil
            await host.unsubscribeRun(subscription)
            try Task.checkCancellation()
        }
        if let failure { throw failure }
    }
}
