import LinkMedicKit
import SwiftUI

#if os(macOS)
import AppKit
private typealias PlatformColor = NSColor
#else
import UIKit
private typealias PlatformColor = UIColor
#endif

/// User-selectable appearance. Light is the product default; System follows the device.
enum AppAppearance: String, CaseIterable, Identifiable {
    case light, dark, system

    static let storageKey = "linkmedic.appearance"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .light: "Light"
        case .dark: "Dark"
        case .system: "System"
        }
    }

    var colorScheme: ColorScheme? {
        switch self {
        case .light: .light
        case .dark: .dark
        case .system: nil
        }
    }
}

private struct AppearanceModifier: ViewModifier {
    @AppStorage(AppAppearance.storageKey) private var appearance = AppAppearance.light

    func body(content: Content) -> some View {
        content.preferredColorScheme(appearance.colorScheme)
    }
}

extension View {
    func linkMedicAppearance() -> some View {
        modifier(AppearanceModifier())
    }
}

extension Color {
    /// Resolves per color scheme so every signal keeps at least 4.5:1 as text on its ground.
    fileprivate init(light: UInt32, dark: UInt32) {
        #if os(macOS)
        self.init(nsColor: NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(rgb: dark) : NSColor(rgb: light)
        })
        #else
        self.init(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .dark ? UIColor(rgb: dark) : UIColor(rgb: light)
        })
        #endif
    }
}

extension PlatformColor {
    fileprivate convenience init(rgb: UInt32) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}

enum TelemetryTheme {
    static let signalOK = Color(light: 0x047857, dark: 0x34D399)
    static let signalBackup = Color(light: 0xA14A00, dark: 0xF5B041)
    static let signalFreeze = Color(light: 0xC81E1E, dark: 0xFF8080)
    static let signalCobalt = Color(light: 0x1D4ED8, dark: 0x8AB0FF)

    /// Fill for prominent buttons: white label text stays above 4.5:1 in both schemes.
    static let actionFill = Color(light: 0x1D4ED8, dark: 0x2563EB)
    static let freezeFill = Color(light: 0xC81E1E, dark: 0xC81E1E)

    static let okFill = Color(light: 0x047857, dark: 0x059669)

    static let textSecondary = Color(light: 0x445164, dark: 0xB2BDCB)
    static let ground = Color(light: 0xF4F7FA, dark: 0x0E141C)
    static let surface = Color(light: 0xFFFFFF, dark: 0x161E29)
    static let inset = Color(light: 0xF4F7FA, dark: 0x1E2835)
    static let hairline = Color(light: 0xD5DDE6, dark: 0x2B3746)
    static let chartGrid = Color(light: 0xDCE6F7, dark: 0x233246)

    static func color(for state: WatchdogState) -> Color {
        switch state {
        case .healthy: signalOK
        case .degraded, .recovering, .cooldownLocked: signalBackup
        case .silentFreeze, .circuitOpen: signalFreeze
        case .cyclingPlug: signalCobalt
        }
    }

    static func symbol(for state: WatchdogState) -> String {
        switch state {
        case .healthy: "checkmark.shield.fill"
        case .degraded: "exclamationmark.triangle.fill"
        case .silentFreeze: "bolt.slash.fill"
        case .cyclingPlug: "power.circle.fill"
        case .recovering: "antenna.radiowaves.left.and.right"
        case .cooldownLocked: "clock.badge.checkmark.fill"
        case .circuitOpen: "hand.raised.fill"
        }
    }
}

struct InstrumentPanel<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .padding(16)
            .background(TelemetryTheme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(TelemetryTheme.hairline, lineWidth: 1)
            )
    }
}
