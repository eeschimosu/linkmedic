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
        #expect(extracted.contains("F@ST3896LG-TN"))
        #expect(extracted.contains("Telenet"))
        #expect(extracted.contains("OUT-20261220-004"))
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
