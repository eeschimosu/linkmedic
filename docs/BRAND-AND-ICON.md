# LinkMedic Visual Identity & App Icon Specification

## 1. Aesthetic Direction: Daylight Diagnostic Instrument

LinkMedic looks like a medical chart recorder read in daylight: white panels on a pale blue-grey ground, fine grid paper, and one trace per source of truth. The signature element is the recorder itself (`web/src/components/FreezeRecorder.tsx`): what the router reports, drawn above what LinkMedic measures.

**Light is the default on every surface.** The website ignores the operating system setting on a first visit; dark applies only when the visitor picks it (`localStorage` key `linkmedic-theme`). The apps also start in Light and offer Light, Dark or System under Hardware → Appearance.

## 2. Color System

Source of truth: `web/src/styles/global.css` and `apple/Shared/Theme/TelemetryTheme.swift`.

| Web token | Light | Dark | Role |
|---|---|---|---|
| `ground` | `#F4F7FA` | `#0E141C` | Page background |
| `surface` | `#FFFFFF` | `#161E29` | Panels and alternate sections |
| `inset` | `#E9EEF4` | `#1E2835` | Segmented controls, selected cells |
| `line` | `#D5DDE6` | `#2B3746` | Dividers |
| `edge` | `#8290A2` | `#6D7C8F` | Control borders |
| `ink` | `#0D1520` | `#EDF2F7` | Headings and values |
| `ink-2` / `ink-3` | `#445164` / `#5B687A` | `#B2BDCB` / `#8C99AA` | Body copy / labels |
| `action` | `#1D4ED8` | `#8AB0FF` | Buttons, links, active step |
| `ok` | `#047857` | `#34D399` | Main line verified |
| `backup` | `#A14A00` | `#F5B041` | Traffic on the backup line |
| `freeze` | `#C81E1E` | `#FF8080` | Link up, connections dead |

Green, amber and red only ever mean line state. They are not decoration.

## 3. Typography

- **Web:** IBM Plex Sans Variable for everything, IBM Plex Mono 400 for config and commands only. Both self-hosted.
- **Apple (iOS + macOS):** SF Pro, with `.monospacedDigit()` on timers, durations and counters.

## 4. App Icon & Brand Assets

The LinkMedic icon combines three recognizable hardware motifs inside a dark anodized obsidian housing (`#0D1520` with subtle top bezel sheen):
1. **Split Dual-WAN Pulse Wave:** Emerald primary waveform interrupting into an amber failover bridge and recovering cleanly.
2. **Precision Relay Ring:** Machined cobalt power-cycle arc representing guarded smart-plug recovery.
3. **Zero text inside the icon** so it remains razor-sharp from 16×16 macOS menu bar templates up to 1024×1024 App Store artwork.

### Asset Inventory
- `apple/Shared/Assets.xcassets/AppIcon.appiconset/` — 1024×1024 master PNG + macOS 16..512 @1x/@2x PNGs
- `web/public/favicon.svg` — Crisp scalable SVG mark
- `web/public/app-icon.png` — 512×512 PNG for web & social previews
- `web/public/og-image.webp` — 1200×630 Open Graph share card; `og-image.png` is the same card for readers without WebP
- `web/public/hero-light.webp`, `web/public/hero-dark.webp` — 1280×874 homepage and README illustration, one per theme
- `web/public/samples/demo.mp4`, `demo-poster.webp` — 15-second link inspector demo, 1920×1080, H.264 and AAC
- `docs/launch-gallery/` — five 1270×760 gallery slides

The illustration was generated with Gemini and shows the one idea to keep in any new version: the modem is frozen in ice, its lights are still green, and **no cable is cut**. Its background is exactly `ground`, so it needs no frame. Words on the share card are set in IBM Plex Sans, never generated.
