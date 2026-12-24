import type { Level, Report } from "../../worker/check";

const W = 1200;
const H = 630;
const EDGE = 64;
const INK = "#0d1520";
const MUTED = "#445164";
const COLOR: Record<Level, string> = {
  ok: "#047857",
  info: "#5b687a",
  warn: "#a14a00",
  fail: "#c81e1e",
};
const SANS = '"IBM Plex Sans Variable", sans-serif';

function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

export function drawReport(report: Report): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  for (const [step, color] of [
    [15, "#f1f5fb"],
    [75, "#dfe7f4"],
  ] as const) {
    ctx.fillStyle = color;
    for (let x = 0; x < W; x += step) ctx.fillRect(x, 0, 1, H);
    for (let y = 0; y < H; y += step) ctx.fillRect(0, y, W, 1);
  }
  ctx.fillStyle = COLOR[report.verdict];
  ctx.fillRect(0, 0, W, 12);

  const line = (text: string, y: number, font: string, color: string, x = EDGE) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(fit(ctx, text, W - EDGE - x), x, y);
  };
  line(report.target.replace(/^https:\/\/([^/?]+)\/$/, "$1"), 108, `650 54px ${SANS}`, INK);
  line(report.headline, 164, `600 32px ${SANS}`, COLOR[report.verdict]);

  report.checks.forEach((c, i) => {
    const y = 250 + i * 58;
    ctx.beginPath();
    ctx.arc(EDGE + 9, y - 9, 9, 0, Math.PI * 2);
    ctx.fillStyle = COLOR[c.level];
    ctx.fill();
    line(c.label, y, `600 27px ${SANS}`, INK, EDGE + 38);
    line(c.detail, y, `400 27px ${SANS}`, MUTED, EDGE + 230);
  });

  const when = report.checked_at.replace("T", " ").replace(/:\d\dZ$/, " UTC");
  line(`Checked ${when} from ${report.vantage}`, 580, `400 24px ${SANS}`, MUTED);
  ctx.textAlign = "right";
  ctx.font = `600 24px ${SANS}`;
  ctx.fillStyle = INK;
  ctx.fillText("linkmedic.iglustar.io/check", W - EDGE, 580);
  return canvas;
}

export async function saveReportImage(report: Report): Promise<void> {
  await Promise.all(["400", "600", "650"].map((w) => document.fonts.load(`${w} 24px ${SANS}`)));
  const blob = await new Promise<Blob | null>((done) => drawReport(report).toBlob(done));
  if (!blob) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `linkmedic-${new URL(report.target).hostname}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
