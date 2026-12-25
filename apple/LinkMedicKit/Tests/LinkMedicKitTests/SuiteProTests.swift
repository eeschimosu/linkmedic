import Foundation
import Testing
@testable import LinkMedicKit

/// The samples were signed by the website's own code (suite-pro/pro-worker.ts) with a throwaway key pair.
@Suite("Pro")
struct SuiteProTests {
    private let signer = "ptsMMdVRp9i1p5u5FIA3RnjhhU9cI5qGtMqlK5miqqM="
    private let once = "eyJ2IjoxLCJvcmRlciI6IjAxMjM0NTY3ODlhYmNkZWYiLCJpc3N1ZWQiOjE4MDAwMDAwMDAsImFwcCI6ImxpbmttZWRpYyJ9.M3RKWidILazZ1vFgtyeJodJwetzpijsQUPbWNmVAPas22UYoZasCrPExcYk6ystOYg12UM-I63wc-iKu4nPHBA"
    private let year = "eyJ2IjoxLCJvcmRlciI6IjAxMjM0NTY3ODlhYmNkZWYiLCJpc3N1ZWQiOjE4MDAwMDAwMDAsImFwcCI6InN1aXRlIiwiZXhwaXJlcyI6MTgzMTUzNjAwMH0.GucV1Z5xOOqWP7Z5QR_vTY_GFRhin1DtCUSMLHcM1RR42A2H9Oo6QG4jrjbFe2fs3Led2nbeuf2AxNfgSefiCw"
    private let trial = "eyJ2IjoxLCJvcmRlciI6IjAxMjM0NTY3ODlhYmNkZWYiLCJpc3N1ZWQiOjE4MDAwMDAwMDAsImFwcCI6ImxpbmttZWRpYyIsInRlc3QiOnRydWV9.daj3eJ-Z6Hc0qKv0o8zsEHFfdG3N0BWBECIIKqnjeRb1g3j81zK6M8x-CT5k_7MIfhkgpXj6LM2vgSVRpMZMAA"
    private let yearEnd = Date(timeIntervalSince1970: 1_831_536_000)

    @Test("A key from the website opens its own app, and All-Access opens any")
    func acceptsWebsiteKeys() throws {
        let licence = try ProLicence.check(" \(once)\n", app: "linkmedic", publicKey: signer)
        #expect(licence.order == "0123456789abcdef")
        #expect(licence.paidUntil == nil)
        #expect(throws: ProLicence.Refusal.otherApp) {
            try ProLicence.check(once, app: "sienna", publicKey: signer)
        }
        let allAccess = try ProLicence.check(
            year, app: "sienna", publicKey: signer, now: yearEnd.addingTimeInterval(-60)
        )
        #expect(allAccess.paidUntil == yearEnd)
        #expect(throws: ProLicence.Refusal.ended) {
            try ProLicence.check(year, app: "sienna", publicKey: signer, now: yearEnd)
        }
    }

    @Test("Changed keys, test keys and a missing public key are refused")
    func refusesTheRest() {
        let swapped = "\(year.split(separator: ".")[0]).\(once.split(separator: ".")[1])"
        for (key, publicKey) in [(swapped, signer), (trial, signer), ("", signer), ("a.b", signer), (once, "")] {
            #expect(throws: ProLicence.Refusal.unreadable) {
                try ProLicence.check(key, app: "linkmedic", publicKey: publicKey)
            }
        }
    }

    @Test("The app has no shop until there is something to sell, and only a good key opens Pro")
    @MainActor
    func store() throws {
        let defaults = try #require(UserDefaults(suiteName: "suite-pro-tests"))
        defer { defaults.removePersistentDomain(forName: "suite-pro-tests") }
        #expect(ProStore(app: "linkmedic", productID: "x", publicKey: "", defaults: defaults).isOffered == false)

        let store = ProStore(app: "linkmedic", productID: "x", publicKey: signer, defaults: defaults)
        store.unlock(with: "nonsense")
        #expect(store.isPro == false)
        #expect(store.message != nil)
        store.unlock(with: once)
        #expect(store.isPro)
        #expect(store.message == nil)
        store.removeKey()
        #expect(store.isPro == false)
    }
}
