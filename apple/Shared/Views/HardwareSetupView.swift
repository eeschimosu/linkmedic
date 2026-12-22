import LinkMedicKit
import SwiftUI

struct HardwareSetupView: View {
    @Bindable var store: WatchdogStore
    @State private var dryRunOutput: String?
    @AppStorage(AppAppearance.storageKey) private var appearance = AppAppearance.light

    var body: some View {
        Form {
            Group {
                Section("Appearance") {
                    Picker("Appearance", selection: $appearance) {
                        ForEach(AppAppearance.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }

                Section("Smart Plug Recovery Driver") {
                    Picker("Driver", selection: $store.profile.plugDriver) {
                        ForEach(SmartPlugDriverKind.allCases) { kind in
                            Text(kind.displayName).tag(kind)
                        }
                    }
                    Text(store.profile.plugDriver.subtitle)
                        .font(.caption)
                        .foregroundStyle(TelemetryTheme.textSecondary)

                    TextField("Plug Host / IP", text: $store.profile.plugHost)
                    TextField("Flow or Switch ID", text: $store.profile.plugTargetID)
                    TextField("Plug Label", text: $store.profile.plugName)

                    Toggle("Dry-Run Safety Lock (No Live Relay Cuts)", isOn: $store.profile.dryRun)
                        .tint(TelemetryTheme.okFill)
                    Toggle("Arm Automatic Silent-Freeze Cycling", isOn: $store.profile.armed)
                        .tint(TelemetryTheme.actionFill)

                    Button("Run Safe Dry-Run Relay Check") {
                        dryRunOutput = store.runDryRunPlugTest()
                    }
                    .tint(TelemetryTheme.signalCobalt)

                    if let dryRunOutput {
                        Text(dryRunOutput)
                            .font(.caption)
                            .foregroundStyle(TelemetryTheme.signalOK)
                    }
                }

                Section("Anti-Boot-Loop Hysteresis Floors") {
                    Stepper(
                        "Stuck Threshold: \(store.profile.hysteresis.stuckThreshold) ticks",
                        value: $store.profile.hysteresis.stuckThreshold,
                        in: 2...8
                    )
                    Stepper(
                        "Backup Hold-Down: \(store.profile.hysteresis.backupHoldDownMins) min",
                        value: $store.profile.hysteresis.backupHoldDownMins,
                        in: 10...60,
                        step: 5
                    )
                    Stepper(
                        "Cycle Cooldown: \(store.profile.hysteresis.cycleCooldownMins) min",
                        value: $store.profile.hysteresis.cycleCooldownMins,
                        in: 30...360,
                        step: 15
                    )
                    Stepper(
                        "24h Circuit Breaker: \(store.profile.hysteresis.maxCyclesPer24h) cycles",
                        value: $store.profile.hysteresis.maxCyclesPer24h,
                        in: 1...6
                    )
                    Stepper(
                        "Power-Off Duration: \(store.profile.hysteresis.plugOffSeconds) s",
                        value: $store.profile.hysteresis.plugOffSeconds,
                        in: 15...90,
                        step: 5
                    )
                }

                Section("ISP & Dual-WAN Profile (Used in PDF Dossier)") {
                    TextField("ISP Provider", text: $store.profile.isp.provider)
                    TextField("Modem Model", text: $store.profile.isp.modemModel)
                    TextField("Modem MAC", text: $store.profile.isp.modemMAC)
                    Toggle("Modem in Bridge Mode", isOn: $store.profile.isp.bridgeMode)
                    TextField("Primary WAN Interface", text: $store.profile.isp.primaryIface)
                    TextField("Backup WAN Label", text: $store.profile.isp.backupLabel)
                    TextField("UniFi Gateway", text: $store.profile.unifiGatewayHost)
                }

                Section("Local Daemon Endpoint") {
                    Toggle("Use Built-In Offline Hardware Simulator", isOn: $store.profile.useOfflineSimulator)
                    TextField("linkmedicd URL", text: $store.profile.daemonURL)
                    SecureField("API Bearer Token (optional on loopback)", text: $store.daemonBearerToken)
                    Button("Sync Live Daemon Now") {
                        Task {
                            _ = await store.syncFromLiveDaemon()
                        }
                    }
                    .tint(TelemetryTheme.signalCobalt)
                    Text(store.liveConnectionStatus)
                        .font(.caption)
                        .foregroundStyle(TelemetryTheme.textSecondary)
                }
            }
            .listRowBackground(TelemetryTheme.surface)
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
        .background(TelemetryTheme.ground)
        .navigationTitle("Hardware & Guards")
    }
}
