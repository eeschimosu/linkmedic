import { useState } from "react";

type ScreenKey = "freeze" | "healthy" | "outages" | "dossier";

const SCREENS: Record<
  ScreenKey,
  { label: string; light: string; dark: string; alt: string; caption: string }
> = {
  freeze: {
    label: "Freeze",
    light: "/app-freeze-light.webp",
    dark: "/app-freeze-dark.webp",
    alt: "LinkMedic on iPhone during a confirmed silent bridge freeze: Link UP, TCP Dead, 0 of 3 probes passing, Starlink standing by.",
    caption:
      "Confirmed silent freeze: Ethernet carrier up, all three TLS probes timing out, backup line ready.",
  },
  healthy: {
    label: "Healthy",
    light: "/app-healthy-light.webp",
    dark: "/app-healthy-dark.webp",
    alt: "LinkMedic on iPhone with primary WAN verified: green chart trace, 3 of 3 TLS probes passing, backup on hot standby.",
    caption: "Normal operation: three independent TLS probes passing every minute.",
  },
  outages: {
    label: "Outages",
    light: "/app-outages-light.webp",
    dark: "/app-outages-dark.webp",
    alt: "LinkMedic Outage Timeline on iPhone showing logged freezes, total downtime, and carrier-UP proof tags.",
    caption: "Forensic incident ledger recording timestamps, durations, and carrier-UP proof.",
  },
  dossier: {
    label: "PDF",
    light: "/app-dossier-light.webp",
    dark: "/app-dossier-dark.webp",
    alt: "LinkMedic ISP Dossier on iPhone showing the on-device rendered A4 PDF preview and Share PDF button.",
    caption: "On-device CoreGraphics A4 PDF preview ready to share with ISP support.",
  },
};

export default function AppShowcase() {
  const [screen, setScreen] = useState<ScreenKey>("freeze");
  const current = SCREENS[screen];

  return (
    <figure className="m-0 flex flex-col items-center">
      <div className="segmented mb-4" role="group" aria-label="iPhone app screen">
        {(Object.keys(SCREENS) as ScreenKey[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={screen === key}
            onClick={() => setScreen(key)}
          >
            {SCREENS[key].label}
          </button>
        ))}
      </div>
      <div className="w-[min(300px,78vw)] rounded-[46px] phone overflow-hidden shadow-panel bg-ground">
        <img
          className="only-light block w-full h-auto"
          src={current.light}
          width="904"
          height="1966"
          loading="lazy"
          alt={`${current.alt} (light theme)`}
        />
        <img
          className="only-dark block w-full h-auto"
          src={current.dark}
          width="904"
          height="1966"
          loading="lazy"
          alt={`${current.alt} (dark theme)`}
        />
      </div>
      <figcaption className="mt-4 text-[15px] text-ink-2 text-center max-w-[34ch]">
        {current.caption}
      </figcaption>
    </figure>
  );
}
