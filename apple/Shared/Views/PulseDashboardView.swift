import LinkMedicKit
import SwiftUI

struct PulseDashboardView: View {
    @Bindable var store: WatchdogStore
    @State private var showCycleConfirm = false
    @State private var cycleAlertMessage: String?
    @State private var showCycleAlert = false

    private var accentColor: Color {
        TelemetryTheme.color(for: store.state)
    }

    private var isRecoveringOnBackup: Bool {
        store.snapshot.activeWAN == "backup" && !store.snapshot.primaryCarrierUp
    }

    private var activeRouteValue: String {
        if store.snapshot.activeWAN == "backup" {
            return store.profile.isp.backupLabel
        }
        if !store.snapshot.tcpHealthy {
            return "\(store.profile.isp.provider) · no traffic"
        }
        return store.profile.isp.provider
    }

    private var activeRouteTint: Color {
        if store.snapshot.activeWAN == "backup" {
            return TelemetryTheme.signalBackup
        }
        return store.snapshot.tcpHealthy ? TelemetryTheme.signalOK : TelemetryTheme.signalFreeze
    }

    private var passedEndpointCount: Int {
        store.snapshot.endpoints.filter(\.ok).count
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                if store.isSyncStale {
                    HStack(spacing: 8) {
                        Image(systemName: "clock.badge.exclamationmark")
                            .foregroundStyle(TelemetryTheme.signalBackup)
                        Text("Live daemon sync pending — showing last reading.")
                            .font(.caption)
                            .foregroundStyle(TelemetryTheme.textSecondary)
                        Spacer()
                        Button("Sync") {
                            Task { _ = await store.syncFromLiveDaemon() }
                        }
                        .font(.caption.weight(.semibold))
                    }
                    .padding(12)
                    .background(TelemetryTheme.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(TelemetryTheme.signalBackup.opacity(0.45), lineWidth: 1)
                    )
                }

                if store.isSimulatedData {
                    Label("SIMULATED SAMPLE — Not your connection. Switch to Live Daemon under Hardware to see real readings.", systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(.black)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(.orange, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                heroPulseCard
                dualWANMatrix
                guardedRelayCard
                if store.profile.useOfflineSimulator {
                    simulatorTray
                }
            }
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
            .padding(16)
        }
        .background(TelemetryTheme.ground)
        .navigationTitle("LinkMedic")
        .confirmationDialog(
            "Power-Cycle Modem Smart Plug?",
            isPresented: $showCycleConfirm,
            titleVisibility: .visible
        ) {
            Button("Cycle \(store.profile.plugDriver.displayName) (\(store.profile.hysteresis.plugOffSeconds)s OFF)", role: .destructive) {
                Task {
                    do {
                        try await store.performGuardedCycle(confirm: true, reason: "Operator manual cycle from LinkMedic app")
                    } catch {
                        cycleAlertMessage = error.localizedDescription
                        showCycleAlert = true
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("\(store.profile.dryRun ? "[DRY-RUN MODE] No real relay will switch. " : "")Cuts power to \(store.profile.isp.modemModel) for \(store.profile.hysteresis.plugOffSeconds)s so your gateway fails over to \(store.profile.isp.backupLabel) immediately.")
        }
        .alert("Safety Guard Active", isPresented: $showCycleAlert) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(cycleAlertMessage ?? "")
        }
    }

    private var heroPulseCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(store.profile.siteName)\(store.isSimulatedData ? " · Simulator" : "")")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(TelemetryTheme.textSecondary)
                    Text(store.state.displayTitle)
                        .font(.title2.weight(.bold))
                }
                Spacer()
                Image(systemName: TelemetryTheme.symbol(for: store.state))
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(accentColor)
                    .padding(10)
                    .background(accentColor.opacity(0.12), in: Circle())
                    .accessibilityHidden(true)
            }

            // Live Dual-WAN Heartbeat Waveform
            TelemetryWaveformView(samples: store.samples, state: store.state)
                .frame(height: 68)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(waveformAccessibilitySummary)

            Text(store.lastActionBanner)
                .font(.footnote)
                .foregroundStyle(TelemetryTheme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)

            Divider()

            HStack(spacing: 16) {
                metricCell(
                    label: "Active Route",
                    value: activeRouteValue,
                    tint: activeRouteTint
                )
                Spacer()
                metricCell(
                    label: store.snapshot.activeWAN == "backup" ? "Via \(store.profile.isp.backupLabel)" : "TCP/TLS Probes",
                    value: "\(passedEndpointCount)/\(store.snapshot.endpoints.count)",
                    tint: passedEndpointCount > 0
                        ? (store.snapshot.activeWAN == "backup" ? TelemetryTheme.signalBackup : TelemetryTheme.signalOK)
                        : TelemetryTheme.signalFreeze
                )
                Spacer()
                metricCell(
                    label: "24h Cycles",
                    value: "\(store.cyclesInLast24h)/\(store.profile.hysteresis.maxCyclesPer24h)",
                    tint: .primary
                )
            }
        }
        .padding(18)
        .background(TelemetryTheme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(store.state == .healthy ? TelemetryTheme.hairline : accentColor, lineWidth: 1)
        )
    }

    private var waveformAccessibilitySummary: String {
        if store.snapshot.activeWAN == "backup" {
            return "Backup route active via \(store.profile.isp.backupLabel) at \(store.snapshot.backupLatencyMS) milliseconds while primary modem boots."
        }
        if !store.snapshot.tcpHealthy {
            return "Silent freeze alert: \(passedEndpointCount) of \(store.snapshot.endpoints.count) TCP/TLS checks passed while Ethernet carrier stays up."
        }
        return "Primary WAN healthy at \(store.snapshot.avgLatencyMS) milliseconds, \(passedEndpointCount) of \(store.snapshot.endpoints.count) checks passing."
    }

    private func metricCell(label: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(TelemetryTheme.textSecondary)
            Text(value)
                .font(.subheadline.weight(.bold).monospacedDigit())
                .foregroundStyle(tint)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private var dualWANMatrix: some View {
        InstrumentPanel {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Independent WAN Verification")
                        .font(.headline)
                    Spacer()
                    if store.snapshot.isSilentFreeze {
                        Text("Link UP · TCP Dead")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(TelemetryTheme.signalFreeze)
                    } else if isRecoveringOnBackup {
                        Text("Modem Booting")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(TelemetryTheme.signalBackup)
                    }
                }

                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) {
                        primaryRailCard
                        backupRailCard
                    }
                    VStack(spacing: 10) {
                        primaryRailCard
                        backupRailCard
                    }
                }

                Divider()

                // Individual TCP+TLS endpoint probe rows
                VStack(spacing: 8) {
                    ForEach(store.snapshot.endpoints) { ep in
                        HStack {
                            Circle()
                                .fill(ep.ok ? (store.snapshot.activeWAN == "backup" ? TelemetryTheme.signalBackup : TelemetryTheme.signalOK) : TelemetryTheme.signalFreeze)
                                .frame(width: 8, height: 8)
                                .accessibilityHidden(true)
                            Text(ep.endpoint)
                                .font(.subheadline.monospacedDigit())
                            Spacer()
                            if ep.ok {
                                Text(store.snapshot.activeWAN == "backup"
                                    ? "TLS OK · via \(store.profile.isp.backupLabel) · \(ep.latencyMS) ms"
                                    : "TLS OK · \(ep.latencyMS) ms")
                                    .font(.caption.weight(.semibold).monospacedDigit())
                                    .foregroundStyle(store.snapshot.activeWAN == "backup" ? TelemetryTheme.signalBackup : TelemetryTheme.signalOK)
                            } else {
                                Text(ep.error ?? "Timeout")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(TelemetryTheme.signalFreeze)
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    private var primaryRailCard: some View {
        let tcpLabel: String = if isRecoveringOnBackup {
            "Booting"
        } else if store.snapshot.tcpHealthy {
            "TCP \(store.snapshot.avgLatencyMS) ms"
        } else {
            "TCP Black-Hole"
        }
        return wanRailCard(
            title: "\(store.profile.isp.provider) (\(store.profile.isp.primaryIface))",
            subtitle: store.profile.isp.modemModel,
            carrierText: store.snapshot.primaryCarrierUp ? "Carrier UP" : "Carrier DOWN",
            dnsText: isRecoveringOnBackup ? "Power cycled" : (store.snapshot.primaryDNSOK ? "DNS \(store.snapshot.primaryDNSMS) ms" : "DNS Fail"),
            tcpText: tcpLabel,
            isHealthy: store.snapshot.tcpHealthy && store.snapshot.activeWAN == "primary",
            isSilentFreeze: store.snapshot.isSilentFreeze && !isRecoveringOnBackup
        )
    }

    private var backupRailCard: some View {
        wanRailCard(
            title: "\(store.profile.isp.backupLabel) (\(store.profile.isp.backupIface))",
            subtitle: store.snapshot.activeWAN == "backup" ? "Carrying Traffic" : "Hot Standby",
            carrierText: store.snapshot.backupHealthy ? "Link Ready" : "Offline",
            dnsText: "Latency \(store.snapshot.backupLatencyMS) ms",
            tcpText: store.snapshot.activeWAN == "backup" ? "Active Failover" : "Standby OK",
            isHealthy: store.snapshot.backupHealthy && store.snapshot.activeWAN != "backup",
            isSilentFreeze: false
        )
    }

    private func wanRailCard(
        title: String,
        subtitle: String,
        carrierText: String,
        dnsText: String,
        tcpText: String,
        isHealthy: Bool,
        isSilentFreeze: Bool
    ) -> some View {
        let tint: Color = isSilentFreeze ? TelemetryTheme.signalFreeze : (isHealthy ? TelemetryTheme.signalOK : TelemetryTheme.signalBackup)
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Circle().fill(tint).frame(width: 9, height: 9).accessibilityHidden(true)
            }
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(TelemetryTheme.textSecondary)
            VStack(alignment: .leading, spacing: 3) {
                Text(carrierText).font(.caption2.monospacedDigit()).foregroundStyle(TelemetryTheme.textSecondary)
                Text(dnsText).font(.caption2.monospacedDigit()).foregroundStyle(TelemetryTheme.textSecondary)
                Text(tcpText).font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(tint)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TelemetryTheme.inset, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(tint.opacity(0.35), lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
    }

    private var guardedRelayCard: some View {
        InstrumentPanel {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Guarded Smart-Plug Relay")
                            .font(.headline)
                        Text("\(store.profile.plugName) · \(store.profile.dryRun ? "Dry-Run Safe" : "Live")")
                            .font(.caption)
                            .foregroundStyle(TelemetryTheme.textSecondary)
                    }
                    Spacer()
                    Toggle("Auto-cycle", isOn: Binding(
                        get: { store.profile.armed },
                        set: { newVal in
                            Task { await store.setArmedRemote(newVal) }
                        }
                    ))
                    .labelsHidden()
                    .disabled(store.isActionPending)
                    .tint(TelemetryTheme.actionFill)
                    .accessibilityLabel("Auto-cycle")
                }

                HStack(spacing: 6) {
                    Text("Auto-cycle:")
                        .font(.caption)
                        .foregroundStyle(TelemetryTheme.textSecondary)
                    Text(store.profile.armed ? "Armed" : "Disarmed")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(store.profile.armed ? TelemetryTheme.signalCobalt : TelemetryTheme.textSecondary)
                }

                HStack(spacing: 12) {
                    safetyBadge(title: "Threshold", value: "\(store.profile.hysteresis.stuckThreshold) fails")
                    safetyBadge(title: "Hold-Down", value: "\(store.profile.hysteresis.backupHoldDownMins) min")
                    safetyBadge(title: "Cooldown", value: "\(store.profile.hysteresis.cycleCooldownMins) min")
                }

                Button {
                    showCycleConfirm = true
                } label: {
                    HStack {
                        if store.isActionPending {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Image(systemName: "power.circle.fill")
                        }
                        Text(store.isActionPending ? "Sending Cycle Command..." : "Manual Guarded Power Cycle")
                            .fontWeight(.semibold)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                }
                .disabled(store.isActionPending)
                .buttonStyle(.borderedProminent)
                .tint(TelemetryTheme.actionFill)
            }
        }
    }

    private func safetyBadge(title: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.caption2)
                .foregroundStyle(TelemetryTheme.textSecondary)
            Text(value)
                .font(.caption.weight(.bold).monospacedDigit())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(TelemetryTheme.inset, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var simulatorTray: some View {
        InstrumentPanel {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("Offline Hardware Simulator")
                        .font(.subheadline.weight(.semibold))
                    Spacer()
                    Text("Zero real plug calls")
                        .font(.caption)
                        .foregroundStyle(TelemetryTheme.signalOK)
                }
                Text("Rehearse a silent bridge-mode freeze, backup failover, and guarded smart-plug recovery safely offline.")
                    .font(.caption)
                    .foregroundStyle(TelemetryTheme.textSecondary)

                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) {
                        simulatorButtons
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        simulatorButtons
                    }
                }
                .controlSize(.regular)
            }
        }
    }

    @ViewBuilder
    private var simulatorButtons: some View {
        Button("Inject Freeze") {
            withAnimation(.snappy) {
                store.triggerSilentFreezeDemoStep()
            }
        }
        .buttonStyle(.bordered)
        .tint(TelemetryTheme.signalFreeze)

        Button("Complete Recovery") {
            withAnimation(.snappy) {
                store.completeRecoveryDemo()
            }
        }
        .buttonStyle(.bordered)
        .tint(TelemetryTheme.signalOK)

        Button("Reset") {
            withAnimation(.snappy) {
                store.resetToHealthy()
            }
        }
        .buttonStyle(.bordered)
    }
}

struct TelemetryWaveformView: View {
    let samples: [TelemetrySample]
    let state: WatchdogState

    var body: some View {
        Canvas { ctx, size in
            guard samples.count > 1 else { return }
            let insetX: CGFloat = 6
            let plotW = max(1, size.width - insetX * 2)

            // Chart-recorder paper: square grid, legible in both color schemes
            let cell: CGFloat = 11
            var grid = Path()
            for x in stride(from: cell, to: size.width, by: cell) {
                grid.move(to: CGPoint(x: x, y: 0))
                grid.addLine(to: CGPoint(x: x, y: size.height))
            }
            for y in stride(from: cell, to: size.height, by: cell) {
                grid.move(to: CGPoint(x: 0, y: y))
                grid.addLine(to: CGPoint(x: size.width, y: y))
            }
            ctx.stroke(grid, with: .color(TelemetryTheme.chartGrid), lineWidth: 0.5)

            let stepX = plotW / CGFloat(samples.count - 1)
            for i in 1..<samples.count {
                let prev = samples[i - 1]
                let curr = samples[i]
                let x1 = insetX + CGFloat(i - 1) * stepX
                let x2 = insetX + CGFloat(i) * stepX
                let y1 = yPos(for: prev, height: size.height)
                let y2 = yPos(for: curr, height: size.height)

                var seg = Path()
                seg.move(to: CGPoint(x: x1, y: y1))
                seg.addLine(to: CGPoint(x: x2, y: y2))

                let isFreezeSeg = !curr.primaryOK && !curr.onBackup
                let segColor: Color = if curr.onBackup {
                    TelemetryTheme.signalBackup
                } else if isFreezeSeg {
                    TelemetryTheme.signalFreeze
                } else {
                    TelemetryTheme.signalOK
                }
                // Dash freeze segments so freeze vs backup differs by pattern as well as hue.
                let style = StrokeStyle(
                    lineWidth: 2.6,
                    lineCap: .round,
                    lineJoin: .round,
                    dash: isFreezeSeg ? [6, 5] : []
                )
                ctx.stroke(seg, with: .color(segColor), style: style)
            }

            // Terminal pulse dot inset inside plot bounds so it never clips
            if let last = samples.last {
                let pt = CGPoint(x: size.width - insetX, y: yPos(for: last, height: size.height))
                let dotColor = TelemetryTheme.color(for: state)
                ctx.fill(Path(ellipseIn: CGRect(x: pt.x - 4.5, y: pt.y - 4.5, width: 9, height: 9)), with: .color(dotColor))
            }
        }
    }

    private func yPos(for sample: TelemetrySample, height: CGFloat) -> CGFloat {
        if !sample.primaryOK && !sample.onBackup {
            return height * 0.88
        }
        let ms = sample.onBackup ? sample.backupLatencyMS : sample.primaryLatencyMS
        let clamped = min(max(Double(ms), 5), 50)
        let norm = (clamped - 5) / 45.0
        return height * (0.22 + norm * 0.48)
    }
}
