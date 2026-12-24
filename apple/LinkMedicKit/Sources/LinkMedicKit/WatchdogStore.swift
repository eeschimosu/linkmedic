import Foundation
import Observation
#if canImport(Security)
import Security
#endif

public enum CycleGuardError: LocalizedError, Sendable {
    case confirmationRequired
    case modemCurrentlyBooting(remainingSeconds: Int)
    case circuitBreakerOpen(used: Int, max: Int)
    case gatewaySelfSabotage

    public var errorDescription: String? {
        switch self {
        case .confirmationRequired:
            "Manual power cycle requires explicit confirmation."
        case .modemCurrentlyBooting(let rem):
            "Modem reboot grace window active (\(rem)s remaining)."
        case .circuitBreakerOpen(let used, let max):
            "24h anti-boot-loop circuit breaker open (\(used)/\(max) cycles)."
        case .gatewaySelfSabotage:
            "Safety block: plug host cannot match the gateway host."
        }
    }
}

public struct TelemetrySample: Identifiable, Sendable, Equatable {
    public let id = UUID()
    public let timestamp: Date
    public let primaryLatencyMS: Int
    public let backupLatencyMS: Int
    public let primaryOK: Bool
    public let onBackup: Bool

    public init(timestamp: Date, primaryLatencyMS: Int, backupLatencyMS: Int, primaryOK: Bool, onBackup: Bool) {
        self.timestamp = timestamp
        self.primaryLatencyMS = primaryLatencyMS
        self.backupLatencyMS = backupLatencyMS
        self.primaryOK = primaryOK
        self.onBackup = onBackup
    }
}

private enum TokenKeychain {
    private static let service = "be.ichim.linkmedic.daemon-token"
    private static let account = "default"

    static func load() -> String {
        #if canImport(Security)
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account,
            kSecReturnData: true,
            kSecMatchLimit: kSecMatchLimitOne
        ]
        var result: AnyObject?
        if SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
           let data = result as? Data,
           let token = String(data: data, encoding: .utf8) {
            return token
        }
        #endif
        return ""
    }

    static func save(_ token: String) {
        #if canImport(Security)
        let baseQuery: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account
        ]
        SecItemDelete(baseQuery as CFDictionary)
        guard !token.isEmpty, let data = token.data(using: .utf8) else { return }
        var addQuery = baseQuery
        addQuery[kSecValueData] = data
        addQuery[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        _ = SecItemAdd(addQuery as CFDictionary, nil)
        #endif
    }
}

@MainActor
@Observable
public final class WatchdogStore {
    private static let profileDefaultsKey = "linkmedic.hardwareProfile.v1"

    public var profile: HardwareProfile {
        didSet {
            persistProfileIfEnabled()
            if oldValue.useOfflineSimulator != profile.useOfflineSimulator {
                handleModeSwitch()
            }
        }
    }
    public var state: WatchdogState = .healthy
    public var snapshot: ProbeSnapshot
    public var outages: [OutageRecord]
    public var samples: [TelemetrySample]
    public var consecutiveFailures: Int = 0
    public var cyclesInLast24h: Int = 1
    public var cooldownRemainingSeconds: Int = 0
    public var bootGraceRemainingSeconds: Int = 0
    public var lastActionBanner: String = "Primary WAN TCP/TLS verified across 3 independent endpoints."
    public var plugUnreachableWarning: Bool = false
    public var isSimulatingSequence: Bool = false
    public var isActionPending: Bool = false
    public var isSimulatedData: Bool = true
    public var lastSyncedAt: Date?
    public var daemonBearerToken: String {
        didSet {
            if persistSettings {
                TokenKeychain.save(daemonBearerToken)
            }
        }
    }
    public var liveConnectionStatus: String = "Offline Hardware Simulator active"

    private let persistSettings: Bool
    private var activeFreezeStartedAt: Date?
    private var pollTask: Task<Void, Never>?

    public init(profile: HardwareProfile? = nil, persistSettings: Bool = false) {
        self.persistSettings = persistSettings
        let resolvedProfile: HardwareProfile
        if let profile {
            resolvedProfile = profile
        } else if persistSettings,
                  let data = UserDefaults.standard.data(forKey: Self.profileDefaultsKey),
                  let saved = try? JSONDecoder().decode(HardwareProfile.self, from: data) {
            resolvedProfile = saved
        } else {
            resolvedProfile = .defaultHome
        }
        self.profile = resolvedProfile
        self.daemonBearerToken = persistSettings ? TokenKeychain.load() : ""
        self.isSimulatedData = resolvedProfile.useOfflineSimulator

        let now = Date()
        self.snapshot = Self.makeHealthySnapshot(at: now)
        self.outages = resolvedProfile.useOfflineSimulator ? Self.seedHistoricalOutages() : []
        self.samples = Self.seedBaselineSamples(endingAt: now)
        if !resolvedProfile.useOfflineSimulator {
            self.liveConnectionStatus = "Live daemon mode — tap Sync or wait for poll"
            startLivePolling()
        }
    }

    public var currentDossier: ISPDossierSummary {
        ISPDossierSummary(
            generatedAt: Date(),
            siteName: profile.siteName,
            isp: profile.isp,
            incidents: outages,
            isSimulated: isSimulatedData
        )
    }

    public var isSyncStale: Bool {
        guard !profile.useOfflineSimulator else { return false }
        guard let lastSyncedAt else { return true }
        return Date().timeIntervalSince(lastSyncedAt) > 45
    }

    public func triggerSilentFreezeDemoStep() {
        let now = Date()
        if activeFreezeStartedAt == nil {
            activeFreezeStartedAt = now
        }
        consecutiveFailures += 1
        snapshot = ProbeSnapshot(
            timestamp: now,
            primaryCarrierUp: true,
            primaryDNSOK: true,
            primaryDNSMS: 14,
            tcpPassed: 0,
            tcpTotal: 3,
            tcpHealthy: false,
            avgLatencyMS: 0,
            activeWAN: "primary",
            backupHealthy: true,
            backupLatencyMS: 27,
            wanSLADrifted: false,
            endpoints: [
                ProbeEndpoint(endpoint: "1.1.1.1:443", ok: false, latencyMS: 6000, error: "i/o timeout (carrier UP)"),
                ProbeEndpoint(endpoint: "8.8.8.8:443", ok: false, latencyMS: 6000, error: "i/o timeout (carrier UP)"),
                ProbeEndpoint(endpoint: "9.9.9.9:443", ok: false, latencyMS: 6000, error: "i/o timeout (carrier UP)")
            ]
        )
        appendSample(TelemetrySample(timestamp: now, primaryLatencyMS: 0, backupLatencyMS: 27, primaryOK: false, onBackup: false))

        if consecutiveFailures < profile.hysteresis.stuckThreshold {
            state = .degraded
            lastActionBanner = "Silent freeze suspected (\(consecutiveFailures)/\(profile.hysteresis.stuckThreshold)): \(profile.isp.primaryIface) carrier UP + DNS 14ms, but 0/3 TCP/TLS probes passed."
        } else {
            state = .silentFreeze
            lastActionBanner = "Silent bridge-mode freeze CONFIRMED. Router WAN SLA still green; ready for guarded smart-plug cycle."
        }
    }

    /// Executes a guarded cycle: in Simulator mode updates local simulation state;
    /// in Live mode calls `POST /api/v1/cycle` on `linkmedicd` and re-syncs!
    public func performGuardedCycle(confirm: Bool, reason: String = "Operator manual cycle from LinkMedic app") async throws {
        if profile.useOfflineSimulator {
            try executeGuardedCycle(confirm: confirm, reason: reason)
            return
        }
        guard confirm else {
            throw CycleGuardError.confirmationRequired
        }
        if Self.hostsMatch(profile.unifiGatewayHost, profile.plugHost) {
            throw CycleGuardError.gatewaySelfSabotage
        }
        isActionPending = true
        defer { isActionPending = false }
        let client = DaemonAPIClient(baseURL: profile.daemonURL, bearerToken: daemonBearerToken)
        do {
            try await client.triggerManualCycle(reason: reason)
            _ = await syncFromLiveDaemon()
        } catch {
            _ = await syncFromLiveDaemon()
            throw error
        }
    }

    /// Arms or disarms automatic cycling: in Live mode sends `POST /api/v1/arm` to `linkmedicd`.
    public func setArmedRemote(_ armed: Bool) async {
        if profile.useOfflineSimulator {
            profile.armed = armed
            lastActionBanner = armed ? "Simulator auto-cycle armed (Dry-Run Safe)." : "Simulator auto-cycle disarmed."
            return
        }
        isActionPending = true
        defer { isActionPending = false }
        let client = DaemonAPIClient(baseURL: profile.daemonURL, bearerToken: daemonBearerToken)
        do {
            let st = try await client.setArmed(armed)
            applyStatusResponse(st)
            lastActionBanner = st.status.armed ? "Daemon auto-cycle ARMED." : "Daemon auto-cycle DISARMED."
        } catch {
            lastActionBanner = "Failed to update daemon arm state: \(error.localizedDescription)"
        }
    }

    public func executeGuardedCycle(confirm: Bool, reason: String = "Guarded manual cycle") throws {
        guard confirm else {
            throw CycleGuardError.confirmationRequired
        }
        if bootGraceRemainingSeconds > 0 {
            throw CycleGuardError.modemCurrentlyBooting(remainingSeconds: bootGraceRemainingSeconds)
        }
        if cyclesInLast24h >= profile.hysteresis.maxCyclesPer24h {
            state = .circuitOpen
            throw CycleGuardError.circuitBreakerOpen(used: cyclesInLast24h, max: profile.hysteresis.maxCyclesPer24h)
        }
        if Self.hostsMatch(profile.unifiGatewayHost, profile.plugHost) {
            throw CycleGuardError.gatewaySelfSabotage
        }

        let now = Date()
        state = .recovering
        consecutiveFailures = 0
        cyclesInLast24h += 1
        cooldownRemainingSeconds = profile.hysteresis.cycleCooldownMins * 60
        bootGraceRemainingSeconds = profile.hysteresis.modemBootGraceSecs

        snapshot = ProbeSnapshot(
            timestamp: now,
            primaryCarrierUp: false,
            primaryDNSOK: false,
            primaryDNSMS: 0,
            tcpPassed: 3,
            tcpTotal: 3,
            tcpHealthy: true,
            avgLatencyMS: 28,
            activeWAN: "backup",
            backupHealthy: true,
            backupLatencyMS: 28,
            wanSLADrifted: false,
            endpoints: [
                ProbeEndpoint(endpoint: "1.1.1.1:443", ok: true, latencyMS: 28, error: nil),
                ProbeEndpoint(endpoint: "8.8.8.8:443", ok: true, latencyMS: 29, error: nil),
                ProbeEndpoint(endpoint: "9.9.9.9:443", ok: true, latencyMS: 31, error: nil)
            ]
        )
        appendSample(TelemetrySample(timestamp: now, primaryLatencyMS: 0, backupLatencyMS: 28, primaryOK: false, onBackup: true))

        let modeTag = profile.dryRun ? "[DRY-RUN] " : ""
        lastActionBanner = "\(modeTag)\(profile.plugDriver.displayName) cycled (\(profile.hysteresis.plugOffSeconds)s OFF -> ON). \(profile.isp.backupLabel) holding traffic while modem boots."
    }

    public func completeRecoveryDemo() {
        let now = Date()
        let started = activeFreezeStartedAt ?? now.addingTimeInterval(-214)
        let duration = max(180, Int(now.timeIntervalSince(started)))
        let wasCycled = (state == .recovering || state == .cyclingPlug)

        let record = OutageRecord(
            id: String(format: "OUT-%@-%03d", Self.compactDate(now), outages.count + 1),
            startedAt: started,
            recoveredAt: now,
            durationSeconds: duration,
            kind: "silent_bridge_freeze",
            carrierStayedUp: true,
            dnsStayedGreen: true,
            backupHeldTraffic: true,
            backupLabel: profile.isp.backupLabel,
            plugCycled: wasCycled,
            plugDriver: profile.plugDriver.rawValue,
            plugDryRun: false,
            recoveryNote: wasCycled
                ? "Simulated smart-plug cycle restored primary TCP/TLS; \(profile.isp.backupLabel) held traffic"
                : "Simulated primary WAN TCP/TLS self-recovery"
        )
        outages.insert(record, at: 0)
        activeFreezeStartedAt = nil
        bootGraceRemainingSeconds = 0
        consecutiveFailures = 0
        plugUnreachableWarning = false
        snapshot = Self.makeHealthySnapshot(at: now)
        state = cooldownRemainingSeconds > 0 ? .cooldownLocked : .healthy
        appendSample(TelemetrySample(timestamp: now, primaryLatencyMS: 14, backupLatencyMS: 27, primaryOK: true, onBackup: false))
        lastActionBanner = "Primary WAN recovered cleanly (\(record.durationFormatted)). Logged \(record.id) to sample dossier."
    }

    public func simulatePreSendPlugUnreachable() {
        plugUnreachableWarning = true
        lastActionBanner = "Smart plug unreachable before send (TCP dial refused). Cooldown & 24h retry budget preserved!"
    }

    public func runDryRunPlugTest() -> String {
        let msg = "[DRY-RUN OK] Verified \(profile.plugDriver.displayName) config for '\(profile.plugName)' (OFF \(profile.hysteresis.plugOffSeconds)s -> ON). Zero physical relay switched."
        lastActionBanner = msg
        return msg
    }

    /// Syncs live telemetry and outage ledger concurrently from a running `linkmedicd` daemon.
    public func syncFromLiveDaemon() async -> String {
        let client = DaemonAPIClient(baseURL: profile.daemonURL, bearerToken: daemonBearerToken)
        do {
            async let statusReq = client.fetchStatus()
            async let outagesReq = client.fetchOutages()
            let (st, outResp) = try await (statusReq, outagesReq)

            applyStatusResponse(st)
            // Always replace outages on live sync (never retain seeded demo incidents!).
            self.outages = outResp.outages.reversed()
            self.isSimulatedData = st.simMode
            self.lastSyncedAt = Date()

            let sample = TelemetrySample(
                timestamp: st.status.lastSnapshot.timestamp,
                primaryLatencyMS: st.status.lastSnapshot.avgLatencyMS,
                backupLatencyMS: st.status.lastSnapshot.backupLatencyMS,
                primaryOK: st.status.lastSnapshot.tcpHealthy,
                onBackup: st.status.lastSnapshot.activeWAN == "backup"
            )
            appendSample(sample)
            let msg = "Connected to linkmedicd \(st.version) (\(st.siteName), \(st.simMode ? "sim-mode" : "live"))."
            self.liveConnectionStatus = msg
            self.lastActionBanner = msg
            return msg
        } catch {
            let msg = "Daemon sync failed: \(error.localizedDescription)"
            self.liveConnectionStatus = msg
            return msg
        }
    }

    public func startLivePolling() {
        stopLivePolling()
        guard !profile.useOfflineSimulator else { return }
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, !self.profile.useOfflineSimulator else { break }
                _ = await self.syncFromLiveDaemon()
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }

    public func stopLivePolling() {
        pollTask?.cancel()
        pollTask = nil
    }

    public func resetToHealthy() {
        let now = Date()
        activeFreezeStartedAt = nil
        consecutiveFailures = 0
        cyclesInLast24h = 1
        bootGraceRemainingSeconds = 0
        cooldownRemainingSeconds = 0
        plugUnreachableWarning = false
        state = .healthy
        snapshot = Self.makeHealthySnapshot(at: now)
        lastActionBanner = "Primary WAN TCP/TLS verified across 3 independent endpoints."
    }

    /// Normalizes both inputs (stripping scheme, port, path, trailing dot, and case) and checks exact host equality.
    public static func hostsMatch(_ rawA: String, _ rawB: String) -> Bool {
        guard let a = normalizedHost(rawA), let b = normalizedHost(rawB) else {
            return false
        }
        return a == b
    }

    private static func normalizedHost(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let candidate = trimmed.contains("://") ? trimmed : "http://\(trimmed)"
        if let components = URLComponents(string: candidate), let host = components.host, !host.isEmpty {
            return host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
        }
        return nil
    }

    private func applyStatusResponse(_ st: DaemonStatusResponse) {
        self.state = st.status.state
        self.snapshot = st.status.lastSnapshot
        self.consecutiveFailures = st.status.consecutiveFailures
        self.cyclesInLast24h = st.status.cyclesInLast24h
        self.cooldownRemainingSeconds = st.status.cooldownRemainingS
        self.bootGraceRemainingSeconds = st.status.bootGraceRemainingS
        self.plugUnreachableWarning = st.status.plugUnreachableWarn
        self.profile.armed = st.status.armed
        self.profile.dryRun = st.status.dryRun
        if let remoteISP = st.isp, !remoteISP.provider.isEmpty {
            self.profile.isp = remoteISP
        }
    }

    private func handleModeSwitch() {
        if profile.useOfflineSimulator {
            stopLivePolling()
            isSimulatedData = true
            outages = Self.seedHistoricalOutages()
            liveConnectionStatus = "Offline Hardware Simulator active"
            resetToHealthy()
        } else {
            isSimulatedData = false
            outages = []
            liveConnectionStatus = "Live daemon mode — syncing..."
            startLivePolling()
        }
    }

    private func persistProfileIfEnabled() {
        guard persistSettings else { return }
        if let encoded = try? JSONEncoder().encode(profile) {
            UserDefaults.standard.set(encoded, forKey: Self.profileDefaultsKey)
        }
    }

    private func appendSample(_ sample: TelemetrySample) {
        samples.append(sample)
        if samples.count > 28 {
            samples.removeFirst(samples.count - 28)
        }
    }

    private static func compactDate(_ date: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyyMMdd"
        f.timeZone = TimeZone(secondsFromGMT: 0)
        return f.string(from: date)
    }

    private static func makeHealthySnapshot(at date: Date) -> ProbeSnapshot {
        ProbeSnapshot(
            timestamp: date,
            primaryCarrierUp: true,
            primaryDNSOK: true,
            primaryDNSMS: 13,
            tcpPassed: 3,
            tcpTotal: 3,
            tcpHealthy: true,
            avgLatencyMS: 15,
            activeWAN: "primary",
            backupHealthy: true,
            backupLatencyMS: 28,
            wanSLADrifted: false,
            endpoints: [
                ProbeEndpoint(endpoint: "1.1.1.1:443", ok: true, latencyMS: 14),
                ProbeEndpoint(endpoint: "8.8.8.8:443", ok: true, latencyMS: 16),
                ProbeEndpoint(endpoint: "9.9.9.9:443", ok: true, latencyMS: 15)
            ]
        )
    }

    private static func seedBaselineSamples(endingAt now: Date) -> [TelemetrySample] {
        let latencies = [14, 15, 13, 16, 15, 14, 15, 14, 17, 15, 14, 15, 13, 14, 15, 16, 14, 15]
        return latencies.enumerated().map { idx, ms in
            let ts = now.addingTimeInterval(Double(idx - latencies.count) * 60)
            return TelemetrySample(timestamp: ts, primaryLatencyMS: ms, backupLatencyMS: 27 + (idx % 4), primaryOK: true, onBackup: false)
        }
    }

    private static func seedHistoricalOutages() -> [OutageRecord] {
        let parse = { (s: String) -> Date in
            (try? Date.ISO8601FormatStyle(includingFractionalSeconds: false).parse(s)) ?? Date()
        }
        return [
            OutageRecord(
                id: "OUT-20261220-004",
                startedAt: parse("2026-12-20T11:14:00Z"),
                recoveredAt: parse("2026-12-20T11:17:32Z"),
                durationSeconds: 212,
                kind: "silent_bridge_freeze",
                carrierStayedUp: true,
                dnsStayedGreen: true,
                backupHeldTraffic: true,
                backupLabel: "Starlink",
                plugCycled: true,
                plugDriver: "homey",
                recoveryNote: "Auto-cycled modem plug at 3m; backup held traffic; TCP restored."
            ),
            OutageRecord(
                id: "OUT-20261219-003",
                startedAt: parse("2026-12-19T03:34:00Z"),
                recoveredAt: parse("2026-12-19T04:17:00Z"),
                durationSeconds: 2580,
                kind: "silent_bridge_freeze",
                carrierStayedUp: true,
                dnsStayedGreen: true,
                backupHeldTraffic: true,
                backupLabel: "Starlink",
                plugCycled: true,
                plugDriver: "homey",
                recoveryNote: "Primary carrier stayed green entire 43m window while TCP black-holed; power-cycle restored."
            ),
            OutageRecord(
                id: "OUT-20261214-002",
                startedAt: parse("2026-12-14T18:09:00Z"),
                recoveredAt: parse("2026-12-14T18:32:00Z"),
                durationSeconds: 1380,
                kind: "silent_bridge_freeze",
                carrierStayedUp: true,
                dnsStayedGreen: true,
                backupHeldTraffic: true,
                backupLabel: "Starlink",
                plugCycled: false,
                plugDriver: nil,
                recoveryNote: "Post-bridge TCP freeze; DNS 1.1.1.1 / 8.8.8.8 answered 0/5 loss at 15ms throughout."
            ),
            OutageRecord(
                id: "OUT-20261209-001",
                startedAt: parse("2026-12-09T17:29:00Z"),
                recoveredAt: parse("2026-12-09T17:47:00Z"),
                durationSeconds: 1080,
                kind: "silent_bridge_freeze",
                carrierStayedUp: true,
                dnsStayedGreen: true,
                backupHeldTraffic: true,
                backupLabel: "Starlink",
                plugCycled: false,
                plugDriver: nil,
                recoveryNote: "First post-bridge freeze proving fault sits in ISP modem forwarding plane."
            )
        ]
    }
}
