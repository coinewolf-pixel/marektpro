import { randomBytes, randomUUID } from "node:crypto";
import { dayOf, dayStartIso } from "./period";

const PUBLIC_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function newId(): string {
  return randomUUID();
}

export function newSyncToken(): string {
  return randomBytes(24).toString("hex");
}

export function newPublicId(kind: "ST" | "BR" | "TM"): string {
  const bytes = randomBytes(8);
  let body = "";
  for (let i = 0; i < 8; i++) {
    body += PUBLIC_ALPHABET[bytes[i]! % PUBLIC_ALPHABET.length];
  }
  return `MP-${kind}-${body}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** Начало сегодняшнего дня по Еревану: сервер живёт по UTC, и без этого «сегодня» началось бы в четыре утра. */
export function startOfTodayIso(now = Date.now()): string {
  return dayStartIso(dayOf(now));
}
