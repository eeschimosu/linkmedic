import LinkMedicKit
import SwiftUI

@main
struct LinkMedicIOSApp: App {
    @State private var store = WatchdogStore(persistSettings: true)

    var body: some Scene {
        WindowGroup {
            TabView {
                NavigationStack {
                    PulseDashboardView(store: store)
                }
                .tabItem {
                    Label("Pulse", systemImage: "waveform.path.ecg")
                }

                NavigationStack {
                    OutageTimelineView(store: store)
                }
                .tabItem {
                    Label("Outages", systemImage: "clock.arrow.circlepath")
                }

                NavigationStack {
                    DossierExportView(store: store)
                }
                .tabItem {
                    Label("Dossier", systemImage: "doc.richtext")
                }

                NavigationStack {
                    HardwareSetupView(store: store)
                }
                .tabItem {
                    Label("Hardware", systemImage: "slider.horizontal.3")
                }
            }
            .tint(TelemetryTheme.signalCobalt)
            .linkMedicAppearance()
        }
    }
}
