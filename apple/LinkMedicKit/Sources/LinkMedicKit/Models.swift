import Foundation

public enum WatchdogState: String, Codable, Sendable, CaseIterable {
    case healthy = "HEALTHY"
    case degraded = "DEGRADED"
    case silentFreeze = "SILENT_FREEZE"
    case cyclingPlug = "CYCLING_PLUG"
    case recovering = "RECOVERING"
    case cooldownLocked = "COOLDOWN_LOCKED"
    case circuitOpen = "CIRCUIT_OPEN"

    public var displayTitle: String {
        switch self {
        case .healthy: "Primary WAN Verified"
        case .degraded: "Probe Failure Detected"
        case .silentFreeze: "Silent Bridge Freeze"
        case .cyclingPlug: "Cycling Smart Plug"
        case .recovering: "Modem Booting (Backup Active)"
        case .cooldownLocked: "Recovered · Cooldown Guard"
        case .circuitOpen: "Circuit Breaker Open"
        }
    }

    public var shortStatus: String {
        switch self {
        case .healthy: "Healthy"
        case .degraded: "Degraded"
        case .silentFreeze: "Silent Freeze"
        case .cyclingPlug: "Cycling"
        case .recovering: "Failover Active"
        case .cooldownLocked: "Cooldown"
        case .circuitOpen: "Circuit Open"
        }
    }
}

public enum SmartPlugDriverKind: String, Codable, Sendable, CaseIterable, Identifiable {
    case homey = "homey"
    case shelly = "shelly"
    case tplinkMatter = "tplink_matter"
    case mock = "mock"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .homey: "Homey Pro Flow"
        case .shelly: "Shelly Gen2/3 Plug S"
        case .tplinkMatter: "TP-Link / Matter Bridge"
        case .mock: "Offline Hardware Simulator"
        }
    }

    public var subtitle: String {
        switch self {
        case .homey: "Triggers local Homey flow (OFF 30s -> ON inside hub)"
        case .shelly: "Uses hardware toggle_after timer on local LAN RPC"
        case .tplinkMatter: "Calls local Matter/Kasa bridge timed power cycle"
        case .mock: "Safe in-memory simulator, zero physical relay calls"
        }
    }
}

public struct ProbeEndpoint: Codable, Sendable, Identifiable, Equatable {
    public var id: String { endpoint }
    public let endpoint: String
    public let ok: Bool
    public let latencyMS: Int
    public let error: String?

    enum CodingKeys: String, CodingKey {
        case endpoint
        case ok
        case latencyMS = "latency_ms"
        case error
    }

    public init(endpoint: String, ok: Bool, latencyMS: Int, error: String? = nil) {
        self.endpoint = endpoint
        self.ok = ok
        self.latencyMS = latencyMS
        self.error = error
    }
}

public struct ProbeSnapshot: Codable, Sendable, Equatable {
    public let timestamp: Date
    public let primaryCarrierUp: Bool
    public let primaryDNSOK: Bool
    public let primaryDNSMS: Int
    public let tcpPassed: Int
    public let tcpTotal: Int
    public let tcpHealthy: Bool
    public let avgLatencyMS: Int
    public let activeWAN: String // "primary", "backup", "none"
    public let backupHealthy: Bool
    public let backupLatencyMS: Int
    public let wanSLADrifted: Bool
    public let endpoints: [ProbeEndpoint]

    enum CodingKeys: String, CodingKey {
        case timestamp
        case primaryCarrierUp = "primary_carrier_up"
        case primaryDNSOK = "primary_dns_ok"
        case primaryDNSMS = "primary_dns_ms"
        case tcpPassed = "tcp_passed"
        case tcpTotal = "tcp_total"
        case tcpHealthy = "tcp_healthy"
        case avgLatencyMS = "avg_latency_ms"
        case activeWAN = "active_wan"
        case backupHealthy = "backup_healthy"
        case backupLatencyMS = "backup_latency_ms"
        case wanSLADrifted = "wan_sla_drifted"
        case endpoints
    }

    public var isSilentFreeze: Bool {
        primaryCarrierUp && !tcpHealthy
    }

    public init(
        timestamp: Date,
        primaryCarrierUp: Bool,
        primaryDNSOK: Bool,
        primaryDNSMS: Int,
        tcpPassed: Int,
        tcpTotal: Int,
        tcpHealthy: Bool,
        avgLatencyMS: Int,
        activeWAN: String,
        backupHealthy: Bool,
        backupLatencyMS: Int,
        wanSLADrifted: Bool = false,
        endpoints: [ProbeEndpoint]
    ) {
        self.timestamp = timestamp
        self.primaryCarrierUp = primaryCarrierUp
        self.primaryDNSOK = primaryDNSOK
        self.primaryDNSMS = primaryDNSMS
        self.tcpPassed = tcpPassed
        self.tcpTotal = tcpTotal
        self.tcpHealthy = tcpHealthy
        self.avgLatencyMS = avgLatencyMS
        self.activeWAN = activeWAN
        self.backupHealthy = backupHealthy
        self.backupLatencyMS = backupLatencyMS
        self.wanSLADrifted = wanSLADrifted
        self.endpoints = endpoints
    }
}

public struct OutageRecord: Codable, Sendable, Identifiable, Equatable {
    public let id: String
    public let startedAt: Date
    public let recoveredAt: Date?
    public let durationSeconds: Int
    public let kind: String
    public let carrierStayedUp: Bool
    public let dnsStayedGreen: Bool
    public let backupHeldTraffic: Bool
    public let backupLabel: String
    public let plugCycled: Bool
    public let plugDriver: String?
    public let plugDryRun: Bool?
    public let recoveryNote: String

    enum CodingKeys: String, CodingKey {
        case id
        case startedAt = "started_at"
        case recoveredAt = "recovered_at"
        case durationSeconds = "duration_seconds"
        case kind
        case carrierStayedUp = "carrier_stayed_up"
        case dnsStayedGreen = "dns_stayed_green"
        case backupHeldTraffic = "backup_held_traffic"
        case backupLabel = "backup_label"
        case plugCycled = "plug_cycled"
        case plugDriver = "plug_driver"
        case plugDryRun = "plug_dry_run"
        case recoveryNote = "recovery_note"
    }

    public var durationFormatted: String {
        let mins = durationSeconds / 60
        let secs = durationSeconds % 60
        if mins == 0 { return "\(secs)s" }
        if secs == 0 { return "\(mins)m" }
        return "\(mins)m \(secs)s"
    }

    public init(
        id: String,
        startedAt: Date,
        recoveredAt: Date?,
        durationSeconds: Int,
        kind: String,
        carrierStayedUp: Bool,
        dnsStayedGreen: Bool,
        backupHeldTraffic: Bool,
        backupLabel: String,
        plugCycled: Bool,
        plugDriver: String?,
        plugDryRun: Bool? = false,
        recoveryNote: String
    ) {
        self.id = id
        self.startedAt = startedAt
        self.recoveredAt = recoveredAt
        self.durationSeconds = durationSeconds
        self.kind = kind
        self.carrierStayedUp = carrierStayedUp
        self.dnsStayedGreen = dnsStayedGreen
        self.backupHeldTraffic = backupHeldTraffic
        self.backupLabel = backupLabel
        self.plugCycled = plugCycled
        self.plugDriver = plugDriver
        self.plugDryRun = plugDryRun
        self.recoveryNote = recoveryNote
    }
}

public struct ISPProfile: Codable, Sendable, Equatable {
    public var provider: String
    public var modemModel: String
    public var modemMAC: String
    public var bridgeMode: Bool
    public var primaryIface: String
    public var backupLabel: String
    public var backupIface: String
    public var accountRef: String
    public var monthlyFeeEUR: Double

    public init(
        provider: String = "Telenet",
        modemModel: String = "F@ST3896LG-TN",
        modemMAC: String = "00:00:5E:00:53:01",
        bridgeMode: Bool = true,
        primaryIface: String = "eth3",
        backupLabel: String = "Starlink",
        backupIface: String = "eth4",
        accountRef: String = "SAMPLE-0001",
        monthlyFeeEUR: Double = 68.50
    ) {
        self.provider = provider
        self.modemModel = modemModel
        self.modemMAC = modemMAC
        self.bridgeMode = bridgeMode
        self.primaryIface = primaryIface
        self.backupLabel = backupLabel
        self.backupIface = backupIface
        self.accountRef = accountRef
        self.monthlyFeeEUR = monthlyFeeEUR
    }
}

public struct HysteresisSettings: Codable, Sendable, Equatable {
    public var stuckThreshold: Int = 3
    public var backupHoldDownMins: Int = 15
    public var cycleCooldownMins: Int = 120
    public var maxCyclesPer24h: Int = 4
    public var plugOffSeconds: Int = 30
    public var modemBootGraceSecs: Int = 240

    public init(
        stuckThreshold: Int = 3,
        backupHoldDownMins: Int = 15,
        cycleCooldownMins: Int = 120,
        maxCyclesPer24h: Int = 4,
        plugOffSeconds: Int = 30,
        modemBootGraceSecs: Int = 240
    ) {
        self.stuckThreshold = max(2, stuckThreshold)
        self.backupHoldDownMins = max(10, backupHoldDownMins)
        self.cycleCooldownMins = max(30, cycleCooldownMins)
        self.maxCyclesPer24h = min(6, max(1, maxCyclesPer24h))
        self.plugOffSeconds = min(120, max(15, plugOffSeconds))
        self.modemBootGraceSecs = max(120, modemBootGraceSecs)
    }
}

public struct HardwareProfile: Codable, Sendable, Equatable {
    public var siteName: String
    public var daemonURL: String
    public var useOfflineSimulator: Bool
    public var unifiGatewayHost: String
    public var plugDriver: SmartPlugDriverKind
    public var plugHost: String
    public var plugTargetID: String
    public var plugName: String
    public var dryRun: Bool
    public var armed: Bool
    public var isp: ISPProfile
    public var hysteresis: HysteresisSettings

    public static let defaultHome = HardwareProfile(
        siteName: "Home",
        daemonURL: "http://127.0.0.1:8742",
        useOfflineSimulator: true,
        unifiGatewayHost: "192.0.2.1",
        plugDriver: .homey,
        plugHost: "http://192.0.2.50",
        plugTargetID: "modem-restart",
        plugName: "Modem smart plug",
        dryRun: true,
        armed: false,
        isp: ISPProfile(),
        hysteresis: HysteresisSettings()
    )

    public init(
        siteName: String,
        daemonURL: String,
        useOfflineSimulator: Bool,
        unifiGatewayHost: String,
        plugDriver: SmartPlugDriverKind,
        plugHost: String,
        plugTargetID: String,
        plugName: String,
        dryRun: Bool,
        armed: Bool,
        isp: ISPProfile,
        hysteresis: HysteresisSettings
    ) {
        self.siteName = siteName
        self.daemonURL = daemonURL
        self.useOfflineSimulator = useOfflineSimulator
        self.unifiGatewayHost = unifiGatewayHost
        self.plugDriver = plugDriver
        self.plugHost = plugHost
        self.plugTargetID = plugTargetID
        self.plugName = plugName
        self.dryRun = dryRun
        self.armed = armed
        self.isp = isp
        self.hysteresis = hysteresis
    }
}

public struct ISPDossierSummary: Sendable, Equatable {
    public let generatedAt: Date
    public let siteName: String
    public let isp: ISPProfile
    public let incidents: [OutageRecord]
    public let isSimulated: Bool

    public var verifiedIncidents: [OutageRecord] {
        incidents.filter { $0.kind != "manual_cycle" && ($0.plugDryRun ?? false) == false }
    }

    public var totalIncidents: Int { verifiedIncidents.count }
    public var silentFreezeCount: Int {
        verifiedIncidents.filter { $0.carrierStayedUp && $0.dnsStayedGreen }.count
    }
    public var autoRecoveredCount: Int { verifiedIncidents.filter(\.plugCycled).count }
    public var totalDowntimeSeconds: Int { verifiedIncidents.reduce(0) { $0 + $1.durationSeconds } }
    public var totalDowntimeMinutes: Double { Double(totalDowntimeSeconds) / 60.0 }

    public var impactedDayCount: Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0) ?? .gmt
        let days = Set(verifiedIncidents.map { cal.startOfDay(for: $0.startedAt) })
        return days.count
    }

    public var estimatedCreditEUR: Double {
        guard isp.monthlyFeeEUR > 0, impactedDayCount > 0 else { return 0 }
        return (isp.monthlyFeeEUR / 30.0) * Double(impactedDayCount)
    }

    public var executiveSummary: String {
        let mode = isp.bridgeMode ? "bridge mode (ruling out customer LAN/NAT routing)" : "router mode"
        if totalIncidents == 0 {
            return "No verified ISP outage incidents are recorded for \(isp.provider) (\(isp.modemModel)). Manual test cycles and dry-run rehearsals are excluded."
        }
        let prefix = isSimulated ? "[SIMULATED SAMPLE] " : ""
        return String(
            format: "%@%d verified TCP/TLS egress outage(s) totaling %.1f minutes across %d day(s) on %@ modem %@ (MAC %@) in %@. In %d/%d incidents, both physical Ethernet carrier (%@) and DNS probes remained UP while new TCP/HTTPS flows black-holed.",
            prefix, totalIncidents, totalDowntimeMinutes, impactedDayCount, isp.provider, isp.modemModel, isp.modemMAC, mode,
            silentFreezeCount, totalIncidents, isp.primaryIface
        )
    }

    public init(
        generatedAt: Date = Date(),
        siteName: String,
        isp: ISPProfile,
        incidents: [OutageRecord],
        isSimulated: Bool = false
    ) {
        self.generatedAt = generatedAt
        self.siteName = siteName
        self.isp = isp
        self.incidents = incidents
        self.isSimulated = isSimulated
    }
}
