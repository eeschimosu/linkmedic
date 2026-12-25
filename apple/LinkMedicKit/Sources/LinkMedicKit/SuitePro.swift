import CryptoKit
import Foundation
import Observation
import StoreKit
import SwiftUI

/*
  Pro. Every Iglustar app carries this same file; eeschimosu/linkmedic has the original.

  iPhone, iPad and Apple TV buy Pro in the App Store. A Mac app from the website takes the licence
  key the website signs, and checks it here without a network. While the App Store does not sell the
  product and `publicKey` is empty, the app shows nothing about Pro and locks nothing.
*/
public enum SuitePro {
    /// Public half of the website's PRO_SIGNING_KEY: Ed25519, 32 raw bytes, base64.
    public static let publicKey = ""
}

/// `payload.signature`, both base64url. The signature covers the text of the payload part.
public struct ProLicence: Decodable, Equatable, Sendable {
    let v: Int
    public let app: String
    public let order: String
    public let expires: Int?
    public let test: Bool?

    public enum Refusal: LocalizedError, Equatable {
        case unreadable, otherApp, ended

        public var errorDescription: String? {
            switch self {
            case .unreadable: "That is not a valid licence key. Copy it again from the website."
            case .otherApp: "This key is for another Iglustar app."
            case .ended: "This key has ended. Open the website for the next one."
            }
        }
    }

    public var paidUntil: Date? { expires.map { Date(timeIntervalSince1970: TimeInterval($0)) } }

    public static func check(
        _ text: String,
        app: String,
        publicKey: String,
        now: Date = .now,
        acceptsTest: Bool = false
    ) throws -> ProLicence {
        let parts = text.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 2,
              let payload = decode(parts[0]),
              let signature = decode(parts[1]),
              let raw = Data(base64Encoded: publicKey),
              let signer = try? Curve25519.Signing.PublicKey(rawRepresentation: raw),
              signer.isValidSignature(signature, for: Data(parts[0].utf8)),
              let licence = try? JSONDecoder().decode(ProLicence.self, from: payload),
              licence.v == 1,
              acceptsTest || licence.test != true
        else { throw Refusal.unreadable }
        guard licence.app == app || licence.app == "suite" else { throw Refusal.otherApp }
        if let end = licence.paidUntil, end <= now { throw Refusal.ended }
        return licence
    }

    private static func decode(_ part: Substring) -> Data? {
        let base64 = part.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        return Data(base64Encoded: base64 + String(repeating: "=", count: (4 - base64.count % 4) % 4))
    }
}

@MainActor
@Observable
public final class ProStore {
    public enum Source: Equatable, Sendable {
        case appStore
        case licence(ProLicence)
    }

    public private(set) var source: Source?
    public private(set) var product: Product?
    public private(set) var isBuying = false
    public private(set) var message: String?

    public var isPro: Bool { source != nil }
    public var acceptsKeys: Bool {
        #if os(macOS)
        !publicKey.isEmpty
        #else
        false
        #endif
    }
    /// False until there is something to buy, so an app never shows a shop that cannot sell.
    public var isOffered: Bool { isPro || product != nil || acceptsKeys }

    private let app: String
    private let productID: String
    private let publicKey: String
    private let defaults: UserDefaults
    private static let slot = "iglustar.pro.licence"

    /// `app` is the name the website signs into the key, `productID` the App Store's non-consumable.
    public init(
        app: String,
        productID: String,
        publicKey: String = SuitePro.publicKey,
        defaults: UserDefaults = .standard
    ) {
        self.app = app
        self.productID = productID
        self.publicKey = publicKey
        self.defaults = defaults
    }

    /// Runs as long as the app does: `.task { await pro.run() }` on the first view.
    public func run() async {
        #if os(macOS)
        if acceptsKeys, let saved = defaults.string(forKey: Self.slot) { unlock(with: saved) }
        #else
        await refreshPurchase()
        product = try? await Product.products(for: [productID]).first
        for await update in StoreKit.Transaction.updates {
            await refreshPurchase()
            if case .verified(let transaction) = update { await transaction.finish() }
        }
        #endif
    }

    /// Keeps the key only when it is good.
    public func unlock(with key: String) {
        #if DEBUG
        let acceptsTest = true
        #else
        let acceptsTest = false
        #endif
        do {
            let licence = try ProLicence.check(key, app: app, publicKey: publicKey, acceptsTest: acceptsTest)
            defaults.set(key, forKey: Self.slot)
            source = .licence(licence)
            message = nil
        } catch {
            source = nil
            message = error.localizedDescription
        }
    }

    public func removeKey() {
        defaults.removeObject(forKey: Self.slot)
        source = nil
        message = nil
    }

    public func buy() async {
        guard let product, !isBuying else { return }
        isBuying = true
        defer { isBuying = false }
        message = nil
        do {
            switch try await product.purchase() {
            case .success(.verified(let transaction)):
                await refreshPurchase()
                await transaction.finish()
            case .success(.unverified):
                message = "The App Store could not confirm this purchase. Try to restore it."
            case .pending:
                message = "This purchase waits for approval. Pro turns on by itself after that."
            case .userCancelled:
                break
            @unknown default:
                break
            }
        } catch {
            message = error.localizedDescription
        }
    }

    public func restore() async {
        message = nil
        do {
            try await AppStore.sync()
            await refreshPurchase()
            if !isPro { message = "This Apple Account has no Pro purchase to restore." }
        } catch StoreKitError.userCancelled {
            return
        } catch {
            message = error.localizedDescription
        }
    }

    private func refreshPurchase() async {
        var owned = false
        for await entitlement in StoreKit.Transaction.currentEntitlements {
            if case .verified(let transaction) = entitlement, transaction.productID == productID { owned = true }
        }
        source = owned ? .appStore : nil
    }
}

/// A section for the app's settings. It is empty while there is nothing to buy.
public struct ProSettingsSection: View {
    private let name: String
    private let site: URL
    private let store: ProStore
    @State private var key = ""

    /// `site` is the app's website, for example `linkmedic.iglustar.io`.
    public init(name: String, site: URL, store: ProStore) {
        self.name = name
        self.site = site
        self.store = store
    }

    public var body: some View {
        if store.isOffered {
            Section {
                if let source = store.source {
                    Label("Pro is on. Thank you.", systemImage: "checkmark.seal.fill")
                    if case .licence(let licence) = source {
                        if let end = licence.paidUntil {
                            LabeledContent("Paid until", value: end.formatted(date: .long, time: .omitted))
                        }
                        Button("Remove the key from this Mac", role: .destructive) { store.removeKey() }
                    }
                } else {
                    if let product = store.product { purchase(product) }
                    #if os(macOS)
                    if store.acceptsKeys { licenceEntry }
                    #endif
                }
                if let message = store.message {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            } header: {
                Text("\(name) Pro")
            }
        }
    }

    @ViewBuilder
    private func purchase(_ product: Product) -> some View {
        Button {
            Task { await store.buy() }
        } label: {
            LabeledContent("Get Pro, yours to keep", value: product.displayPrice)
        }
        .disabled(store.isBuying)
        Button("Restore a purchase") {
            Task { await store.restore() }
        }
        .disabled(store.isBuying)
    }

    #if os(macOS)
    @ViewBuilder
    private var licenceEntry: some View {
        TextField("Licence key", text: $key)
            .autocorrectionDisabled()
            .onSubmit(unlock)
        Button("Unlock Pro", action: unlock)
            .disabled(key.isEmpty)
        Link("Buy a key on the website", destination: site)
    }

    private func unlock() {
        store.unlock(with: key)
        if store.isPro { key = "" }
    }
    #endif
}
