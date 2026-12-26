import { createHash, getCiphers } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt3Des, encrypt3Des, resolveNativeCipher } from "../devices/hdm-client";

const KEY = createHash("sha256").update("hdm-password").digest().subarray(0, 24);
const SAMPLES = [
  Buffer.from('{"seq":1,"password":"x"}'),
  Buffer.alloc(8, 7),
  Buffer.from("Ապրանք · Товар · Item ".repeat(40)),
];

describe("ՀԴՄ 3DES cipher selection (Electron BoringSSL has no des-ede3-ecb)", () => {
  it("picks des-ede3 when only the BoringSSL name exists", () => {
    expect(resolveNativeCipher(["aes-256-cbc", "des-ede3"])).toBe("des-ede3");
    expect(resolveNativeCipher(["des-ede3-ecb", "des-ede3"])).toBe("des-ede3-ecb");
  });

  it("falls back to the software implementation when no native 3DES exists", () => {
    expect(resolveNativeCipher(["aes-256-cbc"])).toBeNull();
  });

  it("native OpenSSL names and the software fallback produce identical ciphertext", () => {
    for (const plain of SAMPLES) {
      const reference = encrypt3Des(plain, KEY, "des-ede3-ecb");
      if (getCiphers().includes("des-ede3")) expect(encrypt3Des(plain, KEY, "des-ede3").equals(reference)).toBe(true);
      expect(encrypt3Des(plain, KEY, null).equals(reference)).toBe(true);
    }
  });

  it("software fallback decrypts what the native cipher encrypted, and the reverse", () => {
    for (const plain of SAMPLES) {
      const nativeEncrypted = encrypt3Des(plain, KEY, "des-ede3-ecb");
      expect(decrypt3Des(nativeEncrypted, KEY, null).equals(plain)).toBe(true);
      const softEncrypted = encrypt3Des(plain, KEY, null);
      expect(decrypt3Des(softEncrypted, KEY, "des-ede3-ecb").equals(plain)).toBe(true);
    }
  });
});
