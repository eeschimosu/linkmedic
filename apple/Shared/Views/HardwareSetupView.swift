import LinkMedicKit
import SwiftUI

struct HardwareSetupView: View {
    @Bindable var store: WatchdogStore
    let pro: ProStore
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

                    labeledField("Plug Host / IP", text: $store.profile.plugHost, isURL: true)
                    labeledField("Flow or Switch ID", text: $store.profile.plugTargetID, technical: true)
                    labeledField("Plug Label", text: $store.profile.plugName)

                    Toggle("Dry-Run Safety Lock (No Live Relay Cuts)", isOn: $store.profile.dryRun)
                        .tint(TelemetryTheme.okFill)
                    Toggle("Arm Automatic Silent-Freeze Cycling", isOn: Binding(
                        get: { store.profile.armed },
                        set: { newVal in Task { await store.setArmedRemote(newVal) } }
                    ))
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
                    labeledField("ISP Provider", text: $store.profile.isp.provider)
                    labeledField("Modem Model", text: $store.profile.isp.modemModel, technical: true)
                    labeledField("Modem MAC", text: $store.profile.isp.modemMAC, technical: true)
                    labeledField("Account Reference", text: $store.profile.isp.accountRef, technical: true)
                    LabeledContent("Monthly Fee (EUR)") {
                        TextField("68.50", value: $store.profile.isp.monthlyFeeEUR, format: .number.precision(.fractionLength(2)))
                            .multilineTextAlignment(.trailing)
                            #if os(iOS)
                            .keyboardType(.decimalPad)
                            #endif
                    }
                    Toggle("Modem in Bridge Mode", isOn: $store.profile.isp.bridgeMode)
                    labeledField("Primary WAN Interface", text: $store.profile.isp.primaryIface, technical: true)
                    labeledField("Backup WAN Label", text: $store.profile.isp.backupLabel)
                    labeledField("Gateway Host", text: $store.profile.unifiGatewayHost, technical: true)
                }

                Section("Local Daemon Endpoint") {
                    Toggle("Use Built-In Offline Hardware Simulator", isOn: $store.profile.useOfflineSimulator)
                    labeledField("linkmedicd URL", text: $store.profile.daemonURL, isURL: true)
                    LabeledContent("API Bearer Token") {
                        SecureField("Optional on loopback", text: $store.daemonBearerToken)
                            .multilineTextAlignment(.trailing)
                    }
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

                ProSettingsSection(
                    name: "LinkMedic",
                    site: URL(string: "https://linkmedic.iglustar.io/#pro")!,
                    store: pro
                )
            }
            .listRowBackground(TelemetryTheme.surface)
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
        .background(TelemetryTheme.ground)
        .navigationTitle("Hardware & Guards")
    }

    @ViewBuilder
    private func labeledField(_ label: String, text: Binding<String>, isURL: Bool = false, technical: Bool = false) -> some View {
        LabeledContent(label) {
            TextField(label, text: text)
                .multilineTextAlignment(.trailing)
                .autocorrectionDisabled(isURL || technical)
                #if os(iOS)
                .textInputAutocapitalization((isURL || technical) ? .never : .words)
                .keyboardType(isURL ? .URL : .default)
                #endif
        }
    }
}
