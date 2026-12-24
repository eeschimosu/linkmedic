// One incident, two outcomes. Times follow the daemon defaults and /api/v1/simulate:
// probes every 60 s, 3 failures, 30 s power cut, 182 s modem boot.
export type Mode = "linkmedic" | "router";
export type Signal = "ok" | "freeze" | "backup" | "off";

export const FREEZE_AT = 42;
export const CUT_AT = 180;
export const FAILOVER_AT = 182;
export const POWER_BACK_AT = 210;
export const HEALED_AT = 392;
export const MANUAL_UNPLUG_AT = 2520;
export const MANUAL_FIX_AT = 2580;

export const DURATION: Record<Mode, number> = { linkmedic: 480, router: 2700 };
export const TICK: Record<Mode, number> = { linkmedic: 60, router: 300 };

export interface Moment {
  at: number;
  title: string;
  signal: Signal;
}

export const MOMENTS: Record<Mode, Moment[]> = {
  linkmedic: [
    { at: 0, title: "All normal", signal: "ok" },
    { at: FREEZE_AT, title: "Modem freezes", signal: "freeze" },
    { at: CUT_AT, title: "Plug cut, Starlink takes over", signal: "backup" },
    { at: HEALED_AT, title: "Main line back", signal: "ok" },
  ],
  router: [
    { at: 0, title: "All normal", signal: "ok" },
    { at: FREEZE_AT, title: "Modem freezes", signal: "freeze" },
    { at: 1260, title: "Router still says healthy", signal: "freeze" },
    { at: MANUAL_FIX_AT, title: "Someone unplugs it", signal: "ok" },
  ],
};

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface Reading {
  label: string;
  value: string;
  signal: Signal;
}

export function readingsAt(mode: Mode, t: number): Reading[] {
  const lm = mode === "linkmedic";
  const manualUnplugged = !lm && t >= MANUAL_UNPLUG_AT && t < MANUAL_FIX_AT;
  const frozen = t >= FREEZE_AT && t < (lm ? CUT_AT : MANUAL_UNPLUG_AT);
  const cut = lm && t >= CUT_AT && t < POWER_BACK_AT;
  const switching = lm && t >= CUT_AT && t < FAILOVER_AT;
  const backup = lm && t >= FAILOVER_AT && t < HEALED_AT;
  const failedChecks = Math.min(3, Math.floor(t / 60));

  let connections = "3 of 3 work";
  if (frozen) {
    connections = lm && failedChecks > 0 ? `0 of 3 (check ${failedChecks}/3)` : "0 of 3 work";
  }
  if (manualUnplugged) connections = "0 of 3 (unplugged)";
  if (switching) connections = "Switching";

  let route = "Main line";
  if (frozen || manualUnplugged) route = "Nowhere";
  if (switching) route = "Switching";
  if (backup) route = "Starlink";

  let plug = "On, 13.7 W";
  if (cut) plug = "Off for 30 s";
  else if (manualUnplugged) plug = "Unplugged";
  else if (backup) plug = "On, modem booting";

  const traffic: Signal =
    frozen || switching || manualUnplugged ? "freeze" : backup ? "backup" : "ok";
  const routerDown = switching || backup || manualUnplugged;

  return [
    {
      label: "Router says",
      value: routerDown ? "Main line down" : "Healthy",
      signal: routerDown ? "off" : "ok",
    },
    { label: "New connections", value: connections, signal: traffic },
    { label: "Traffic goes via", value: route, signal: traffic },
    { label: "Modem plug", value: plug, signal: cut || manualUnplugged ? "backup" : "off" },
  ];
}
