import type { PrintImage } from "../shared/types";

export interface SlipLine {
  left: string;
  /** Сумма у правого края. */
  right?: string;
  size?: number;
  bold?: boolean;
  center?: boolean;
}

/** Ширина печати бумаги 80 мм при 203 точках на дюйм. */
const WIDTH = 576;
const PAD = 8;
const FONT = '"MarketPro Sans", sans-serif';

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return [...lines, line];
}

/** Листок для чекового принтера: любой язык печатается, потому что принтер получает точки, а не буквы. */
export async function drawSlip(lines: SlipLine[]): Promise<PrintImage> {
  await Promise.all([document.fonts.load(`400 24px ${FONT}`, "Աаa"), document.fonts.load(`700 24px ${FONT}`, "Աаa")]);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const font = (line: SlipLine) => `${line.bold ? 700 : 400} ${line.size ?? 24}px ${FONT}`;
  let y = PAD;
  const rows = lines.map((line) => {
    ctx.font = font(line);
    const right = line.right ? ctx.measureText(line.right).width + 16 : 0;
    const text = wrap(ctx, line.left, WIDTH - PAD * 2 - right);
    const height = Math.round((line.size ?? 24) * 1.35);
    const top = y;
    y += text.length * height + 4;
    return { line, text, height, top };
  });
  canvas.height = y + PAD;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "top";
  for (const { line, text, height, top } of rows) {
    ctx.font = font(line);
    ctx.textAlign = line.center ? "center" : "left";
    text.forEach((part, i) => ctx.fillText(part, line.center ? WIDTH / 2 : PAD, top + i * height));
    if (line.right) {
      ctx.textAlign = "right";
      ctx.fillText(line.right, WIDTH - PAD, top + (text.length - 1) * height);
    }
  }
  const { data } = ctx.getImageData(0, 0, WIDTH, canvas.height);
  const bytes = new Uint8Array((WIDTH / 8) * canvas.height);
  for (let i = 0; i < data.length / 4; i += 1) if (data[i * 4]! < 128) bytes[i >> 3]! |= 0x80 >> (i & 7);
  let text = "";
  for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return { width: WIDTH, height: canvas.height, bits: btoa(text) };
}
