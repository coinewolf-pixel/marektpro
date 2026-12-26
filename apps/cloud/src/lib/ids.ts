import { randomBytes, randomUUID } from "node:crypto";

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

export function startOfTodayIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}
