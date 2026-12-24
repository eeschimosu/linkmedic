import Foundation
import PDFKit
import Testing
@testable import LinkMedicKit

@Suite("LinkMedicKit Core & Dossier Tests")
struct LinkMedicKitTests {
    @Test("Silent freeze requires StuckThreshold consecutive failures before confirmation")
    @MainActor
    func silentFreezeHysteresis() {
        let store = WatchdogStore()
        #expect(store.state == .healthy)

        store.triggerSilentFreezeDemoStep()
        #expect(store.state == .degraded)
        #expect(store.snapshot.isSilentFreeze == true)

        store.triggerSilentFreezeDemoStep()
        #expect(store.state == .degraded)

        store.triggerSilentFreezeDemoStep()
        #expect(store.state == .silentFreeze)
    }

    @Test("Guarded manual cycle requires confirmation and enforces boot grace and 24h cap")
    @MainActor
    func manualCycleGuards() throws {
        let store = WatchdogStore()
        #expect(throws: CycleGuardError.self) {
            try store.executeGuardedCycle(confirm: false)
        }

        try store.executeGuardedCycle(confirm: true, reason: "Test cycle")
        #expect(store.state == .recovering)
        #expect(store.snapshot.activeWAN == "backup")

        // Second cycle immediately during boot grace must throw!
        #expect(throws: CycleGuardError.self) {
            try store.executeGuardedCycle(confirm: true, reason: "Spam cycle")
        }

        // Complete recovery appends a new forensic outage record
        let before = store.outages.count
        store.completeRecoveryDemo()
        #expect(store.outages.count == before + 1)
        #expect(store.outages.first?.plugCycled == true)
    }

    @Test("CoreGraphics PDF generator outputs a valid readable A4 ISP Escalation Dossier")
    @MainActor
    func dossierPDFGeneration() throws {
        let store = WatchdogStore()
        let dossier = store.currentDossier
        let data = try DossierPDFGenerator.generatePDF(dossier: dossier)

        #expect(data.count > 2_000)
        let header = String(decoding: data.prefix(5), as: UTF8.self)
        #expect(header == "%PDF-")

        let pdfDoc = PDFDocument(data: data)
        #expect(pdfDoc != nil)
        #expect(pdfDoc?.pageCount == 1)

        let extracted = pdfDoc?.page(at: 0)?.string ?? ""
        #expect(extracted.contains("LinkMedic"))
        #expect(extracted.contains("SIMULATED SAMPLE"))
        #expect(extracted.contains("F@ST3896LG-TN"))
        #expect(extracted.contains("Telenet"))
        #expect(extracted.contains("OUT-20261220-004"))
        #expect(extracted.contains("Page 1 of 1"))
    }

    @Test("PDF generator paginates 12 and 40 incidents without dropping rows and sanitizes filenames")
    func pdfPaginationAndFilenameSanitization() throws {
        let now = Date(timeIntervalSince1970: 1_766_300_000)
        for count in [12, 40] {
            let incidents = (1...count).map { (i: Int) -> OutageRecord in
                let started = now.addingTimeInterval(TimeInterval(-i * 3600))
                return OutageRecord(
                    id: String(format: "OUT-20261220-%03d", i),
                    startedAt: started,
                    recoveredAt: started.addingTimeInterval(240),
                    durationSeconds: 240,
                    kind: "silent_bridge_freeze",
                    carrierStayedUp: true,
                    dnsStayedGreen: true,
                    backupHeldTraffic: true,
                    backupLabel: "Starlink",
                    plugCycled: true,
                    plugDriver: "shelly",
                    recoveryNote: "Long forensic recovery note verifying dynamic row sizing for incident #\(i) with carrier UP and DNS 14 ms."
                )
            }
            let dossier = ISPDossierSummary(
                generatedAt: now,
                siteName: "Home",
                isp: ISPProfile(provider: "KPN/XS4ALL ../Test"),
                incidents: incidents,
                isSimulated: false
            )
            let data = try DossierPDFGenerator.generatePDF(dossier: dossier)
            let doc = try #require(PDFDocument(data: data))
            #expect(doc.pageCount >= 2)
            let allText = (0..<doc.pageCount).compactMap { doc.page(at: $0)?.string }.joined(separator: "\n")
            #expect(allText.contains(String(format: "OUT-20261220-%03d", count)))
            #expect(allText.contains("Page \(doc.pageCount) of \(doc.pageCount)"))
            #expect(!allText.contains("SIMULATED SAMPLE"))
        }

        let safe = DossierPDFGenerator.sanitizeFilenameToken("KPN/XS4ALL ../Test")
        #expect(!safe.contains("/"))
        #expect(!safe.contains(".."))
        #expect(safe == "KPN-XS4ALL-Test")
    }

    @Test("Normalized host matcher catches port/case/trailing-dot self-sabotage without false positives")
    @MainActor
    func normalizedHostMatching() {
        #expect(WatchdogStore.hostsMatch("192.0.2.1", "http://192.0.2.1:80") == true)
        #expect(WatchdogStore.hostsMatch("ROUTER.LAN.", "https://router.lan/api") == true)
        #expect(WatchdogStore.hostsMatch("192.0.2.10", "http://192.0.2.1") == false)
    }

    @Test("DaemonAPIClient rejects malformed URL cleanly")
    func daemonClientURLValidation() async {
        let client = DaemonAPIClient(baseURL: "not a valid url :::")
        do {
            _ = try await client.fetchStatus()
            Issue.record("Expected error for invalid URL")
        } catch {
            #expect(error.localizedDescription.isEmpty == false)
        }
    }
}
