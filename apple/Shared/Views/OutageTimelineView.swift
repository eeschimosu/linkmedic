import LinkMedicKit
import SwiftUI

struct OutageTimelineView: View {
    @Bindable var store: WatchdogStore

    var body: some View {
        List {
            if store.isSimulatedData {
                Section {
                    Label("SIMULATED SAMPLE — Switch to Live Daemon under Hardware to inspect real outages.", systemImage: "exclamationmark.triangle.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(TelemetryTheme.signalBackup)
                }
                .listRowBackground(TelemetryTheme.surface)
            }

            Section {
                HStack(spacing: 16) {
                    statBlock(title: "Logged Freezes", value: "\(store.outages.count)", tint: .primary)
                    Divider()
                    statBlock(
                        title: "Total Downtime",
                        value: String(format: "%.1f min", store.currentDossier.totalDowntimeMinutes),
                        tint: TelemetryTheme.signalFreeze
                    )
                    Divider()
                    statBlock(
                        title: "Auto-Cycled",
                        value: "\(store.currentDossier.autoRecoveredCount)",
                        tint: TelemetryTheme.signalCobalt
                    )
                }
                .padding(.vertical, 6)
            } header: {
                Text("Forensic Summary")
                    .foregroundStyle(TelemetryTheme.textSecondary)
            }
            .listRowBackground(TelemetryTheme.surface)

            Section {
                if store.outages.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("No freezes logged yet")
                            .font(.subheadline.weight(.semibold))
                        Text("When LinkMedic detects a silent bridge-mode freeze, every UTC timestamp, carrier reading, and recovery proof appears here.")
                            .font(.caption)
                            .foregroundStyle(TelemetryTheme.textSecondary)
                    }
                    .padding(.vertical, 8)
                } else {
                    ForEach(store.outages) { outage in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(outage.id)
                                    .font(.subheadline.weight(.bold).monospacedDigit())
                                Spacer()
                                Text(outage.durationFormatted)
                                    .font(.subheadline.weight(.bold).monospacedDigit())
                                    .foregroundStyle(TelemetryTheme.signalFreeze)
                            }

                            Text(outage.startedAt.formatted(date: .abbreviated, time: .shortened))
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(TelemetryTheme.textSecondary)

                            HStack(spacing: 12) {
                                proofLabel(
                                    text: outage.carrierStayedUp ? "Carrier UP" : "Carrier Down",
                                    color: TelemetryTheme.textSecondary
                                )
                                proofLabel(
                                    text: outage.dnsStayedGreen ? "DNS Green" : "DNS Fail",
                                    color: outage.dnsStayedGreen ? TelemetryTheme.signalOK : TelemetryTheme.textSecondary
                                )
                                if outage.backupHeldTraffic {
                                    proofLabel(text: "\(outage.backupLabel) Held", color: TelemetryTheme.signalBackup)
                                }
                                if outage.plugCycled {
                                    proofLabel(text: (outage.plugDryRun ?? false) ? "Dry-Run Cycle" : "Plug Cycled", color: TelemetryTheme.signalCobalt)
                                }
                            }

                            Text(outage.recoveryNote)
                                .font(.footnote)
                                .foregroundStyle(TelemetryTheme.textSecondary)
                        }
                        .padding(.vertical, 6)
                    }
                }
            } header: {
                Text("Incident Ledger (outages.jsonl)")
                    .foregroundStyle(TelemetryTheme.textSecondary)
            }
            .listRowBackground(TelemetryTheme.surface)
        }
        .scrollContentBackground(.hidden)
        .background(TelemetryTheme.ground)
        .navigationTitle("Outage Timeline")
    }

    private func statBlock(title: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.caption)
                .foregroundStyle(TelemetryTheme.textSecondary)
            Text(value)
                .font(.title3.weight(.bold).monospacedDigit())
                .foregroundStyle(tint)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func proofLabel(text: String, color: Color) -> some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(color)
    }
}
