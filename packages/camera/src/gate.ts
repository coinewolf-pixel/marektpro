import { sameGoods } from "./pick.js";

/** Один случайный кадр может прочитаться неверно, поэтому код принимается, когда его увидели дважды подряд. */
const CONFIRM_MS = 700;
/** Тот же товар считается второй раз, только когда его убрали от камеры и поднесли снова. */
const GONE_MS = 900;

export class ScanGate {
  private candidate = "";
  private candidateAt = 0;
  private accepted = "";
  private acceptedSeenAt = 0;

  /** true: код пора отдать кассе. */
  see(code: string, nowMs: number): boolean {
    if (code === this.accepted && nowMs - this.acceptedSeenAt < GONE_MS) {
      this.acceptedSeenAt = nowMs;
      return false;
    }
    // пачка ещё перед камерой, и вместо кода маркировки прочитался её обычный штрихкод: это тот же товар
    if (this.accepted && nowMs - this.acceptedSeenAt < GONE_MS && sameGoods(this.accepted, code)) {
      this.acceptedSeenAt = nowMs;
      return false;
    }
    const confirmed = code === this.candidate && nowMs - this.candidateAt < CONFIRM_MS;
    this.candidate = code;
    this.candidateAt = nowMs;
    if (!confirmed) return false;
    this.candidate = "";
    this.accepted = code;
    this.acceptedSeenAt = nowMs;
    return true;
  }
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Часть кадра, которую человек видит в окошке: читаем её, а не то, что осталось за краем. */
export function visiblePart(video: { width: number; height: number }, box: { width: number; height: number }): Rect {
  if (!(box.width > 0 && box.height > 0)) return { x: 0, y: 0, ...video };
  const scale = Math.max(box.width / video.width, box.height / video.height);
  const width = Math.min(video.width, box.width / scale);
  const height = Math.min(video.height, box.height / scale);
  return { x: (video.width - width) / 2, y: (video.height - height) / 2, width, height };
}

/** Середина видимой части кадра без уменьшения: здесь держат мелкие коды. */
export function centerPart(part: Rect, maxSide: number): Rect {
  const width = Math.min(part.width, maxSide, Math.max(part.width / 2, 320));
  const height = Math.min(part.height, maxSide);
  return { x: part.x + (part.width - width) / 2, y: part.y + (part.height - height) / 2, width, height };
}
