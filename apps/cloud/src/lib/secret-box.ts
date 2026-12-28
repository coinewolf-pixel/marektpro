import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { sessionSecret } from "./session";

/**
 * Ключи, которые владелец платформы вводит в админке (бот, Idram), лежат в базе зашифрованными.
 * Ключ шифрования выводится из SESSION_SECRET сервера: копия базы без него бесполезна.
 */
const cipherKey = (purpose: string) => createHash("sha256").update(`${purpose}:${sessionSecret()}`).digest();

export function seal(purpose: string, text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(purpose), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** `null`, если SESSION_SECRET сменили: тогда ключ вводят заново. */
export function unseal(purpose: string, sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(purpose), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
