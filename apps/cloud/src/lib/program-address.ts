import { clientIp } from "./rate-limit";
import { shared } from "./shared-state";

/**
 * Программы до 0.1.73 спрашивают обновление без ключа. Их узнаём по адресу: касса из того же магазина каждые 15 секунд
 * подтверждает себя ключом, программа бухгалтера входом. Чужому с другого адреса файл не отдаём.
 */
const KEEP_MS = 10 * 60_000;
const MAX = 20_000;
const seen = shared("program-address", () => new Map<string, number>());

/** В IPv6 у одного дома общие первые 64 бита, остальное у каждой программы своё. */
function network(ip: string): string {
  const plain = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  if (!plain.includes(":")) return plain;
  const [head = "", tail] = plain.split("::");
  const left = head.split(":").filter(Boolean);
  const right = (tail ?? "").split(":").filter(Boolean);
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return all.slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(":");
}

/** Программа с этого адреса только что доказала, что она наша. */
export function rememberProgram(request: Request, now = Date.now()): void {
  const ip = clientIp(request);
  if (ip === "unknown") return;
  if (seen.size >= MAX) for (const [key, at] of seen) if (now - at > KEEP_MS) seen.delete(key);
  if (seen.size >= MAX) seen.clear();
  seen.set(network(ip), now);
}

/** Программа старой версии из магазина, который сейчас на связи. Браузер так ничего не скачает. */
export function knownOldProgram(request: Request, now = Date.now()): boolean {
  if (request.headers.get("authorization") || request.headers.get("user-agent") !== "electron-builder") return false;
  const at = seen.get(network(clientIp(request)));
  return at !== undefined && now - at <= KEEP_MS;
}

export const resetProgramsForTests = (): void => seen.clear();
