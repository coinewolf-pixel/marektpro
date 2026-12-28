import type { HardwareStatus } from "./types.js";

const RECENT_MS = 10 * 60_000;

/**
 * Состояние ՀԴՄ для экрана кассы без обращения к аппарату.
 * Аппарат, с которым просто давно не говорили, не «не работает»: касса подключится к нему сама при чеке.
 */
export function hdmLinkState(link: {
  configured: boolean;
  sessionActive: boolean;
  lastOkAt: number;
  lastFailAt: number;
  now: number;
}): HardwareStatus["hdm"] {
  if (!link.configured) return "missing";
  if (link.lastFailAt > link.lastOkAt) return "offline";
  if (link.sessionActive || (link.lastOkAt > 0 && link.now - link.lastOkAt < RECENT_MS)) return "ready";
  return "idle";
}
