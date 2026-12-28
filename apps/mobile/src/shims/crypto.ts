import { Buffer } from "buffer";
import { scrypt } from "@noble/hashes/scrypt";
import { sha256 } from "@noble/hashes/sha2";

/** Ровно то, что нужно кассе: SHA-256 для пароля ՀԴՄ и scrypt для PIN. 3DES считает des.js. */
export function createHash(name: string) {
  if (name !== "sha256") throw new Error(`Unsupported hash ${name}`);
  const hash = sha256.create();
  const chain = {
    update(data: string | Uint8Array, encoding?: BufferEncoding) {
      hash.update(typeof data === "string" ? Buffer.from(data, encoding ?? "utf8") : data);
      return chain;
    },
    digest(encoding?: BufferEncoding) {
      const result = Buffer.from(hash.digest());
      return encoding ? result.toString(encoding) : result;
    },
  };
  return chain;
}

export const randomBytes = (size: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(size)));
export const randomUUID = () => crypto.randomUUID();

/** Те же N, r, p, что у node:crypto по умолчанию: PIN, заданный в кабинете, подходит и здесь. */
export const scryptSync = (password: string, salt: string, length: number) => Buffer.from(scrypt(Buffer.from(password, "utf8"), Buffer.from(salt, "utf8"), { N: 16384, r: 8, p: 1, dkLen: length }));

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]!), 0) === 0;
}

export const getCiphers = (): string[] => [];

function missing(): never {
  throw new Error("Native ciphers are not available on Android");
}
export { missing as createCipheriv, missing as createDecipheriv };
