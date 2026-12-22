import Foundation
import Observation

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
            "Safety block: plug host cannot match the UniFi gateway host."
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

@MainActor
@Observable
public final class WatchdogStore {
    public var profile: HardwareProfile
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
    public var daemonBearerToken: String = ""
    public var liveConnectionStatus: String = "Offline Hardware Simulator active"

    private var activeFreezeStartedAt: Date?

    public init(profile: HardwareProfile = .defaultHome) {
        self.profile = profile
        let now = Date()
        self.snapshot = Self.makeHealthySnapshot(at: now)
        self.outages = Self.seedHistoricalOutages()
        self.samples = Self.seedBaselineSamples(endingAt: now)
    }

    public var currentDossier: ISPDossierSummary {
        ISPDossierSummary(
            generatedAt: Date(),
            siteName: profile.siteName,
            isp: profile.isp,
            incidents: outages
        )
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
            lastActionBanner = "Silent freeze suspected (\(consecutiveFailures)/\(profile.hysteresis.stuckThreshold)): eth3 carrier UP + DNS 14ms, but 0/3 TCP/TLS probes passed."
        } else {
            state = .silentFreeze
            lastActionBanner = "Silent bridge-mode freeze CONFIRMED. UniFi WAN SLA still green; ready for guarded smart-plug cycle."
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
        if !profile.plugHost.isEmpty, profile.unifiGatewayHost.contains(profile.plugHost.replacingOccurrences(of: "http://", with: "").replacingOccurrences(of: "https://", with: "")) {
            throw CycleGuardError.gatewaySelfSabotage
        }

        let now = Date()
        state = .recovering
        consecutiveFailures = 0
        cyclesInLast24h += 1
        cooldownRemainingSeconds = profile.hysteresis.cycleCooldownMins * 60
        bootGraceRemainingSeconds = profile.hysteresis.modemBootGraceSecs

        // Cutting smart plug drops primary carrier in <1s -> Starlink takes over in ~2s!
        snapshot = ProbeSnapshot(
            timestamp: now,
            primaryCarrierUp: false,
            primaryDNSOK: false,
            primaryDNSMS: 0,
            tcpPassed: 0,
            tcpTotal: 3,
            tcpHealthy: false,
            avgLatencyMS: 0,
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
        lastActionBanner = "\(modeTag)\(profile.plugDriver.displayName) cycled (\(profile.hysteresis.plugOffSeconds)s OFF -> ON). \(profile.isp.backupLabel) holding all traffic while modem cold-boots."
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
            plugDryRun: profile.dryRun,
            recoveryNote: wasCycled
                ? "LinkMedic \(profile.dryRun ? "dry-run " : "")smart-plug cycle restored primary TCP/TLS; \(profile.isp.backupLabel) held traffic seamlessly"
                : "Primary WAN TCP/TLS self-recovered"
        )
        outages.insert(record, at: 0)
        activeFreezeStartedAt = nil
        bootGraceRemainingSeconds = 0
        consecutiveFailures = 0
        plugUnreachableWarning = false
        snapshot = Self.makeHealthySnapshot(at: now)
        state = cooldownRemainingSeconds > 0 ? .cooldownLocked : .healthy
        appendSample(TelemetrySample(timestamp: now, primaryLatencyMS: 14, backupLatencyMS: 27, primaryOK: true, onBackup: false))
        lastActionBanner = "Primary WAN recovered cleanly (\(record.durationFormatted)). Logged \(record.id) to ISP dossier."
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

    /// Syncs live telemetry and outage ledger from a running `linkmedicd` daemon.
    public func syncFromLiveDaemon() async -> String {
        let client = DaemonAPIClient(baseURL: profile.daemonURL, bearerToken: daemonBearerToken)
        do {
            let st = try await client.fetchStatus()
            let outResp = try await client.fetchOutages()
            self.state = st.status.state
            self.snapshot = st.status.lastSnapshot
            self.consecutiveFailures = st.status.consecutiveFailures
            self.cyclesInLast24h = st.status.cyclesInLast24h
            self.cooldownRemainingSeconds = st.status.cooldownRemainingS
            self.bootGraceRemainingSeconds = st.status.bootGraceRemainingS
            self.plugUnreachableWarning = st.status.plugUnreachableWarn
            self.profile.armed = st.status.armed
            self.profile.dryRun = st.status.dryRun
            if !outResp.outages.isEmpty {
                self.outages = outResp.outages.reversed()
            }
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

    public func resetToHealthy() {
        let now = Date()
        activeFreezeStartedAt = nil
        consecutiveFailures = 0
        bootGraceRemainingSeconds = 0
        cooldownRemainingSeconds = 0
        plugUnreachableWarning = false
        state = .healthy
        snapshot = Self.makeHealthySnapshot(at: now)
        lastActionBanner = "Primary WAN TCP/TLS verified across 3 independent endpoints."
    }

    private func appendSample(_ sample: TelemetrySample) {
        samples.append(sample)
        if samples.count > 28 {
            samples.removeFirst(samples.count - 28)
        }
    }

    private static func compactDate(_ date: Date) -> String {
        let f = DateFormatter()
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
        let iso = ISO8601DateFormatter()
        func d(_ s: String) -> Date { iso.date(from: s) ?? Date() }
        return [
            OutageRecord(
                id: "OUT-20261220-004",
                startedAt: d("2026-12-20T11:14:00Z"),
                recoveredAt: d("2026-12-20T11:17:32Z"),
                durationSeconds: 212,
                kind: "silent_bridge_freeze",
                carrierStayedUp: true,
                dnsStayedGreen: true,
                backupHeldTraffic: true,
                backupLabel: "Starlink",
                plugCycled: true,
                plugDriver: "homey",
                recoveryNote: "LinkMedic auto-cycled Fibaro plug at 3m; Starlink held Zoom call in 2s; TCP restored."
            ),
            OutageRecord(
                id: "OUT-20261219-003",
                startedAt: d("2026-12-19T03:34:00Z"),
                recoveredAt: d("2026-12-19T04:17:00Z"),
                durationSeconds: 2580,
                kind: "silent_bridge_freeze",
                carrierStayedUp: true,
                dnsStayedGreen: true,
                backupHeldTraffic: true,
                backupLabel: "Starlink",
                plugCycled: true,
                plugDriver: "homey",
                recoveryNote: "UniFi eth3 stayed green entire 43m window while TCP black-holed; power-cycle restored."
            ),
            OutageRecord(
                id: "OUT-20261214-002",
                startedAt: d("2026-12-14T18:09:00Z"),
                recoveredAt: d("2026-12-14T18:32:00Z"),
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
                startedAt: d("2026-12-09T17:29:00Z"),
                recoveredAt: d("2026-12-09T17:47:00Z"),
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
