import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CloudAuthClient } from "../main/cloud-auth";
import { openDatabase, type MarketProDb } from "../main/db";
import { deviceErrorText } from "../renderer/useDeviceAction";
import type { RegisterInput } from "../shared/types";

const input: RegisterInput = { storeName: " Անի մարկետ ", ownerName: "Անի", email: " ani@shop.am ", password: "secret1", phone: "", consent: true, locale: "ru", cloudUrl: "https://marketpro.am/" };
let db: MarketProDb;
beforeEach(() => {
  db = openDatabase({ dbPath: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-reg-")), "till.sqlite"), schemaPath: path.resolve(__dirname, "../../db/schema.sql") });
});
afterEach(() => db.close());

describe("registering a shop on the till", () => {
  it("asks for a code first and creates the shop only with it", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push([url, JSON.parse(String(init.body))]);
      return new Response("{}");
    }) as unknown as typeof fetch;
    const cloud = new CloudAuthClient({ db, fetchImpl });
    await cloud.register(input);
    await cloud.register(input, "482915");
    expect(calls.map(([url]) => url)).toEqual(["https://marketpro.am/api/auth/register/start", "https://marketpro.am/api/auth/register"]);
    expect(calls[0]![1]).toMatchObject({ storeName: "Անի մարկետ", email: "ani@shop.am", consent: true, locale: "ru" });
    expect(calls[0]![1]).not.toHaveProperty("code");
    expect(calls[1]![1].code).toBe("482915");
  });

  it("explains every refusal of the site in both languages", async () => {
    for (const code of ["email_taken", "phone_taken", "weak_password", "invalid_email", "otp_invalid", "rate_limited", "mail_unavailable", "store_required", "consent_required"]) {
      const cloud = new CloudAuthClient({ db, fetchImpl: (async () => new Response(JSON.stringify({ error: code }), { status: 409 })) as never });
      const raw = await cloud.register(input).then(() => "", (error: Error) => error.message);
      expect(deviceErrorText("ru", raw), code).toMatch(/[А-я]{3}/);
      expect(deviceErrorText("hy", raw), code).toMatch(/[Ա-ֆ]{3}/);
      expect(deviceErrorText("ru", raw), code).not.toMatch(/Неверная почта или пароль|Не удалось войти/);
    }
  });
});
