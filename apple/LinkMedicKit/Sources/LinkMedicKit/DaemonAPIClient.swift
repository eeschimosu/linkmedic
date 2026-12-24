import Foundation

public struct DaemonStatusResponse: Codable, Sendable {
    public let version: String
    public let siteName: String
    public let simMode: Bool
    public let simScenario: String?
    public let isp: ISPProfile?
    public let plugName: String
    public let plugDriver: String
    public let status: DaemonStatusView

    enum CodingKeys: String, CodingKey {
        case version
        case siteName = "site_name"
        case simMode = "sim_mode"
        case simScenario = "sim_scenario"
        case isp
        case plugName = "plug_name"
        case plugDriver = "plug_driver"
        case status
    }
}

public struct DaemonStatusView: Codable, Sendable {
    public let state: WatchdogState
    public let consecutiveFailures: Int
    public let stuckThreshold: Int
    public let cyclesInLast24h: Int
    public let maxCyclesPer24h: Int
    public let cooldownRemainingS: Int
    public let bootGraceRemainingS: Int
    public let lastSnapshot: ProbeSnapshot
    public let armed: Bool
    public let dryRun: Bool
    public let plugUnreachableWarn: Bool

    enum CodingKeys: String, CodingKey {
        case state
        case consecutiveFailures = "consecutive_failures"
        case stuckThreshold = "stuck_threshold"
        case cyclesInLast24h = "cycles_in_last_24h"
        case maxCyclesPer24h = "max_cycles_per_24h"
        case cooldownRemainingS = "cooldown_remaining_s"
        case bootGraceRemainingS = "boot_grace_remaining_s"
        case lastSnapshot = "last_snapshot"
        case armed
        case dryRun = "dry_run"
        case plugUnreachableWarn = "plug_unreachable_warn"
    }
}

public struct DaemonOutagesResponse: Codable, Sendable {
    public let siteName: String
    public let outages: [OutageRecord]

    enum CodingKeys: String, CodingKey {
        case siteName = "site_name"
        case outages
    }
}

public enum DaemonClientError: LocalizedError, Sendable {
    case invalidURL
    case unauthorized
    case conflict(String)
    case httpError(Int)

    public var errorDescription: String? {
        switch self {
        case .invalidURL: "Invalid linkmedicd URL."
        case .unauthorized: "Daemon rejected bearer token (HTTP 401)."
        case .conflict(let msg): msg
        case .httpError(let code): "Daemon returned HTTP \(code)."
        }
    }
}

/// Real Swift 6 Sendable HTTP client for talking to local/Tailnet `linkmedicd`.
/// Uses a non-caching ephemeral URLSession and reusable date parsing for fast LAN polling.
public struct DaemonAPIClient: Sendable {
    public let baseURL: String
    public let bearerToken: String

    private static let session: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        cfg.urlCache = nil
        cfg.timeoutIntervalForRequest = 5
        cfg.timeoutIntervalForResource = 15
        cfg.waitsForConnectivity = false
        return URLSession(configuration: cfg)
    }()

    public init(baseURL: String, bearerToken: String = "") {
        self.baseURL = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        self.bearerToken = bearerToken.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public func fetchStatus() async throws -> DaemonStatusResponse {
        try await request(path: "/api/v1/status", method: "GET", body: nil)
    }

    public func fetchOutages() async throws -> DaemonOutagesResponse {
        try await request(path: "/api/v1/outages", method: "GET", body: nil)
    }

    public func triggerManualCycle(reason: String) async throws {
        struct Payload: Encodable {
            let confirm: Bool
            let reason: String
        }
        let body = try JSONEncoder().encode(Payload(confirm: true, reason: reason))
        let _: [String: AnyCodableIgnore] = try await request(path: "/api/v1/cycle", method: "POST", body: body)
    }

    public func setArmed(_ armed: Bool) async throws -> DaemonStatusResponse {
        struct Payload: Encodable {
            let armed: Bool
        }
        let body = try JSONEncoder().encode(Payload(armed: armed))
        return try await request(path: "/api/v1/arm", method: "POST", body: body)
    }

    private func request<T: Decodable>(path: String, method: String, body: Data?) async throws -> T {
        guard
            let url = URL(string: baseURL + path),
            let scheme = url.scheme?.lowercased(),
            (scheme == "http" || scheme == "https"),
            let host = url.host,
            !host.isEmpty
        else {
            throw DaemonClientError.invalidURL
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 5
        req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if !bearerToken.isEmpty {
            req.setValue("Bearer \(bearerToken)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        let (data, response) = try await Self.session.data(for: req)
        guard let http = response as? HTTPURLResponse else {
            throw DaemonClientError.httpError(0)
        }
        if http.statusCode == 401 {
            throw DaemonClientError.unauthorized
        }
        if http.statusCode == 409 {
            let errObj = try? JSONDecoder().decode([String: String].self, from: data)
            throw DaemonClientError.conflict(errObj?["error"] ?? "Action blocked by daemon safety guard.")
        }
        guard (200..<300).contains(http.statusCode) else {
            throw DaemonClientError.httpError(http.statusCode)
        }

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { dec in
            let container = try dec.singleValueContainer()
            let str = try container.decode(String.self)
            if let d = Self.parseISO8601(str) {
                return d
            }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Bad ISO date: \(str)")
        }
        return try decoder.decode(T.self, from: data)
    }

    /// Fast ISO-8601 parser using `Date.ISO8601FormatStyle` (value type, Sendable, zero heavy formatter alloc).
    private static func parseISO8601(_ str: String) -> Date? {
        if let d = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(str) {
            return d
        }
        return try? Date.ISO8601FormatStyle(includingFractionalSeconds: false).parse(str)
    }
}

private struct AnyCodableIgnore: Decodable {}
