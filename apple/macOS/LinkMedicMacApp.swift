import LinkMedicKit
import SwiftUI

private enum MacSection: String, CaseIterable, Identifiable {
    case pulse = "Live Pulse"
    case outages = "Outage Timeline"
    case dossier = "ISP Dossier PDF"
    case hardware = "Hardware & Guards"

    var id: String { rawValue }
    var icon: String {
        switch self {
        case .pulse: "waveform.path.ecg"
        case .outages: "clock.arrow.circlepath"
        case .dossier: "doc.richtext"
        case .hardware: "slider.horizontal.3"
        }
    }
}

@main
struct LinkMedicMacApp: App {
    @State private var store: WatchdogStore
    @State private var pro = ProStore(app: "linkmedic", productID: "be.ichim.linkmedic.pro")
    @State private var selection: MacSection?
    @State private var confirmMenuCycle = false
    @State private var menuFeedback: String?
    @Environment(\.openWindow) private var openWindow

    init() {
        let s = WatchdogStore(persistSettings: true)
        var initialSection: MacSection = .pulse
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        if args.contains("--ui-freeze") {
            s.triggerSilentFreezeDemoStep()
            s.triggerSilentFreezeDemoStep()
            s.triggerSilentFreezeDemoStep()
        }
        if let idx = args.firstIndex(of: "--ui-tab"), idx + 1 < args.count {
            switch args[idx + 1] {
            case "outages": initialSection = .outages
            case "dossier": initialSection = .dossier
            case "hardware": initialSection = .hardware
            default: initialSection = .pulse
            }
        }
        #endif
        _store = State(initialValue: s)
        _selection = State(initialValue: initialSection)
    }

    var body: some Scene {
        WindowGroup("LinkMedic Telemetry", id: "main") {
            NavigationSplitView {
                List(MacSection.allCases, selection: $selection) { item in
                    Label(item.rawValue, systemImage: item.icon)
                        .tag(item)
                }
                .navigationSplitViewColumnWidth(min: 200, ideal: 220)
            } detail: {
                switch selection ?? .pulse {
                case .pulse:
                    PulseDashboardView(store: store)
                case .outages:
                    OutageTimelineView(store: store)
                case .dossier:
                    DossierExportView(store: store)
                case .hardware:
                    HardwareSetupView(store: store, pro: pro)
                }
            }
            .frame(minWidth: 780, minHeight: 560)
            .tint(TelemetryTheme.signalCobalt)
            .linkMedicAppearance()
            .task { await pro.run() }
        }
        .defaultSize(width: 1040, height: 720)
        .commands {
            CommandMenu("Telemetry") {
                ForEach(Array(MacSection.allCases.enumerated()), id: \.element) { index, section in
                    Button(section.rawValue) { selection = section }
                        .keyboardShortcut(KeyEquivalent(Character("\(index + 1)")), modifiers: .command)
                }
                Divider()
                Button("Sync Live Daemon Now") {
                    Task { _ = await store.syncFromLiveDaemon() }
                }
                .keyboardShortcut("r", modifiers: .command)
            }
        }

        MenuBarExtra {
            VStack(alignment: .leading, spacing: 12) {
                // Header status strip
                HStack(alignment: .center, spacing: 10) {
                    Image(systemName: TelemetryTheme.symbol(for: store.state))
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(TelemetryTheme.color(for: store.state))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(store.state.displayTitle)
                            .font(.headline)
                        Text("\(store.profile.siteName) · \(store.profile.dryRun ? "Dry-Run Safe" : "Live")")
                            .font(.caption)
                            .foregroundStyle(TelemetryTheme.textSecondary)
                    }
                    Spacer()
                }

                // Dual-WAN compact telemetry strip
                HStack(spacing: 8) {
                    hudPill(
                        label: store.profile.isp.provider,
                        value: (store.snapshot.activeWAN == "backup" && !store.snapshot.primaryCarrierUp)
                            ? "Booting"
                            : (store.snapshot.tcpHealthy ? "\(store.snapshot.avgLatencyMS) ms" : "TCP Dead"),
                        tint: (store.snapshot.activeWAN == "backup" && !store.snapshot.primaryCarrierUp)
                            ? TelemetryTheme.signalBackup
                            : (store.snapshot.tcpHealthy ? TelemetryTheme.signalOK : TelemetryTheme.signalFreeze)
                    )
                    hudPill(
                        label: store.profile.isp.backupLabel,
                        value: store.snapshot.activeWAN == "backup" ? "Active" : "\(store.snapshot.backupLatencyMS) ms",
                        tint: store.snapshot.activeWAN == "backup" ? TelemetryTheme.signalBackup : TelemetryTheme.signalOK
                    )
                    hudPill(
                        label: "24h Cap",
                        value: "\(store.cyclesInLast24h)/\(store.profile.hysteresis.maxCyclesPer24h)",
                        tint: .primary
                    )
                }

                TelemetryWaveformView(samples: store.samples, state: store.state)
                    .frame(height: 44)
                    .padding(8)
                    .background(TelemetryTheme.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .strokeBorder(TelemetryTheme.hairline, lineWidth: 1)
                    )

                if let menuFeedback {
                    Text(menuFeedback)
                        .font(.caption)
                        .foregroundStyle(TelemetryTheme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Divider()

                // Two-step guarded manual cycle (prevents accidental 1-click relay cut!)
                if confirmMenuCycle {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Confirm \(store.profile.hysteresis.plugOffSeconds)s smart-plug cut (\(store.profile.dryRun ? "DRY-RUN" : "LIVE"))?")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(TelemetryTheme.signalFreeze)
                        HStack(spacing: 8) {
                            Button("Confirm Cycle", role: .destructive) {
                                Task {
                                    do {
                                        try await store.performGuardedCycle(confirm: true, reason: "macOS menu bar guarded trigger")
                                        menuFeedback = store.lastActionBanner
                                    } catch {
                                        menuFeedback = error.localizedDescription
                                    }
                                    confirmMenuCycle = false
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(TelemetryTheme.freezeFill)
                            .controlSize(.small)

                            Button("Cancel") {
                                confirmMenuCycle = false
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                } else {
                    Button {
                        confirmMenuCycle = true
                    } label: {
                        Label("Guarded Power Cycle...", systemImage: "power.circle")
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.bordered)
                }

                if store.profile.useOfflineSimulator {
                    HStack(spacing: 8) {
                        Text("Simulator")
                            .font(.caption)
                            .foregroundStyle(TelemetryTheme.textSecondary)
                        Spacer()
                        Button("Inject Freeze") {
                            store.triggerSilentFreezeDemoStep()
                            menuFeedback = store.lastActionBanner
                        }
                        Button("Recover") {
                            store.completeRecoveryDemo()
                            menuFeedback = store.lastActionBanner
                        }
                    }
                    .controlSize(.small)
                }

                Divider()

                HStack {
                    Button("Open Console") {
                        openWindow(id: "main")
                        NSApp.activate(ignoringOtherApps: true)
                    }
                    .keyboardShortcut("o", modifiers: .command)
                    Spacer()
                    Button("Quit") {
                        NSApp.terminate(nil)
                    }
                    .keyboardShortcut("q", modifiers: .command)
                    .foregroundStyle(TelemetryTheme.textSecondary)
                }
            }
            .padding(14)
            .frame(width: 310)
            .background(TelemetryTheme.ground)
            .linkMedicAppearance()
        } label: {
            HStack(spacing: 4) {
                Image(systemName: store.state == .healthy ? "waveform.path.ecg" : TelemetryTheme.symbol(for: store.state))
                Text(menuBarLabelText)
                    .monospacedDigit()
            }
        }
        .menuBarExtraStyle(.window)
    }

    private var menuBarLabelText: String {
        if store.snapshot.activeWAN == "backup" {
            return store.profile.isp.backupLabel
        }
        switch store.state {
        case .degraded:
            return "CHECK \(store.consecutiveFailures)/\(store.profile.hysteresis.stuckThreshold)"
        case .silentFreeze, .circuitOpen:
            return "FREEZE"
        case .cyclingPlug, .recovering:
            return "BOOTING"
        case .healthy, .cooldownLocked:
            return "\(store.snapshot.avgLatencyMS)ms"
        }
    }

    private func hudPill(label: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(TelemetryTheme.textSecondary)
            Text(value)
                .font(.caption.weight(.bold).monospacedDigit())
                .foregroundStyle(tint)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
        .background(TelemetryTheme.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(TelemetryTheme.hairline, lineWidth: 1)
        )
    }
}
