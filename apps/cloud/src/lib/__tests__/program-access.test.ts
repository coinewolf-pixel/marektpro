import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as tunnel } from "../../app/api/accountant/tunnel/route";
import { GET, HEAD } from "../../app/api/desktop/updates/[file]/route";
import { GET as pull } from "../../app/api/sync/pull/route";
import { resetAccountantsForTests, saveAccountant } from "../accountant-store";
import { accountantToken } from "../accountants";
import { UPDATE_FILES } from "../desktop-updates";
import { getStore, registerStore, setStoreStatus } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { knownOldProgram, rememberProgram, resetProgramsForTests } from "../program-address";
import { signSession } from "../session";

const EXE = "MarketPro-POS-Setup.exe";
const APK = "MarketPro-POS.apk";
let dir = "";
let seq = 0;

const ask = (file: string, headers: Record<string, string> = {}, query = "", method = "GET") =>
  (method === "HEAD" ? HEAD : GET)(new Request(`https://marketpro.am/api/desktop/updates/${file}${query}`, { method, headers }), { params: Promise.resolve({ file }) });
const status = async (file: string, headers?: Record<string, string>, query?: string) => (await ask(file, headers, query)).status;
const old = (ip: string) => ({ "user-agent": "electron-builder", "cf-connecting-ip": ip });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
async function shop() {
  const n = ++seq;
  const reg = await registerStore({ storeName: `Upd ${n}`, ownerName: "Անի", phone: `0905${String(n).padStart(5, "0")}`, email: `upd${n}@shop.am`, password: "secret1", taxRegime: "turnover", defaultDep: 1, consent: true });
  return { ...reg, apiToken: (await getStore(reg.storeId))!.syncToken! };
}

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync();
  resetAccountantsForTests();
  resetProgramsForTests();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "marketpro-feed-"));
  process.env.STORAGE_DIR = dir;
  fs.mkdirSync(path.join(dir, "releases"));
  for (const file of UPDATE_FILES) fs.writeFileSync(path.join(dir, "releases", file), file.endsWith(".json") ? JSON.stringify({ version: "0.1.99" }) : `data of ${file}`);
});
afterEach(() => {
  delete process.env.STORAGE_DIR;
  vi.restoreAllMocks();
});

describe("who gets our programs", () => {
  it("gives a stranger nothing, neither whole nor in parts", async () => {
    for (const file of UPDATE_FILES) {
      expect(await status(file), file).toBe(401);
      expect((await ask(file, {}, "", "HEAD")).status, file).toBe(401);
      expect(await status(file, { range: "bytes=0-10" }), file).toBe(401);
      expect(await status(file, bearer("wrong")), file).toBe(401);
      expect(await status(file, { ...old("9.9.9.9") }), file).toBe(401);
    }
    expect(await (await ask(EXE)).json()).toEqual({ error: "unauthorized" });
    expect(await status("../secret")).toBe(404);
  });

  it("gives it to a till by its key, to people of the shop and to an accountant", async () => {
    const reg = await shop();
    const till = await ask(EXE, bearer(reg.apiToken));
    expect([till.status, await till.text()]).toEqual([200, `data of ${EXE}`]);
    expect((await ask(EXE, { ...bearer(reg.apiToken), range: "bytes=0-3" })).status).toBe(206);
    const session = signSession({ userId: reg.user.id, organizationId: reg.organizationId, storeId: reg.storeId, role: "owner", name: "Անի", exp: Date.now() + 60_000 });
    expect(await status("latest.yml", { cookie: `mp_session=${session}` })).toBe(200);
    const accountant = await saveAccountant({ email: "book@shop.am", name: "Գայանե", passwordHash: "x" });
    const entry = accountantToken(accountant);
    expect(await status("MarketPro-Accountant-Setup.exe", { cookie: `mp_accountant=${entry}` })).toBe(200);
    expect(await status("accountant.yml", bearer(entry))).toBe(200);
    expect(await status("accountant.yml", bearer(`${entry}x`))).toBe(401);
    expect(await status("latest.yml", { cookie: `mp_session=${session}x` })).toBe(401);
    // магазин не оплачен: касса дорабатывает смену и исправления получает
    await setStoreStatus(reg.storeId, "suspended");
    expect([await status(EXE, bearer(reg.apiToken)), await status(EXE, { cookie: `mp_session=${session}` })]).toEqual([200, 200]);
  });

  it("lets a program without a key update only from a shop that is online now", async () => {
    const reg = await shop();
    expect(await status(EXE, old("5.5.5.5"))).toBe(401);
    // чужой ключ адрес не подтверждает
    await pull(new Request("https://marketpro.am/api/sync/pull?probe=1", { headers: { ...bearer("wrong"), "cf-connecting-ip": "5.5.5.5" } }));
    expect(await status(EXE, old("5.5.5.5"))).toBe(401);
    expect((await pull(new Request("https://marketpro.am/api/sync/pull?probe=1", { headers: { ...bearer(reg.apiToken), "cf-connecting-ip": "5.5.5.5" } }))).status).toBe(200);
    expect([await status("latest.yml", old("5.5.5.5")), await status(EXE, old("5.5.5.5")), await status(EXE, old("5.5.5.6"))]).toEqual([200, 200, 401]);
    // браузеру в том же магазине нужен вход
    expect(await status(EXE, { "user-agent": "Mozilla/5.0", "cf-connecting-ip": "5.5.5.5" })).toBe(401);
    expect(await status(EXE, { ...old("5.5.5.5"), ...bearer("wrong") })).toBe(401);

    const accountant = await saveAccountant({ email: "b2@shop.am", name: "Գայանե", passwordHash: "x" });
    await tunnel(new Request("https://marketpro.am/api/accountant/tunnel", { method: "POST", body: JSON.stringify({ action: "read", tunnelId: "none" }), headers: { cookie: `mp_accountant=${accountantToken(accountant)}`, "cf-connecting-ip": "7.7.7.7" } }));
    expect(await status("MarketPro-Accountant-Setup.exe", old("7.7.7.7"))).toBe(200);
  });

  it("knows the network of a shop and forgets it in ten minutes", () => {
    const from = (ip: string) => new Request("https://marketpro.am/", { headers: old(ip) });
    rememberProgram(from("2a01:5a0:1:2:aaaa::1"), 0);
    rememberProgram(from("::ffff:8.8.8.8"), 0);
    expect(["2a01:5a0:1:2::77", "2a01:05a0:0001:0002:1:2:3:4", "2a01:5a0:1:3::1", "8.8.8.8", "::ffff:8.8.4.4", "::1"].map((ip) => knownOldProgram(from(ip), 60_000))).toEqual([true, true, false, true, false, false]);
    expect(knownOldProgram(from("8.8.8.8"), 11 * 60_000)).toBe(false);
    rememberProgram(new Request("https://marketpro.am/"), 0);
    expect(knownOldProgram(new Request("https://marketpro.am/", { headers: { "user-agent": "electron-builder" } }), 0)).toBe(false);
  });

  it("gives the phone a link that works for a short time and only for its file", async () => {
    const reg = await shop();
    const { version, apk } = (await (await ask("latest-android.json", bearer(reg.apiToken))).json()) as { version: string; apk: string };
    expect(version).toBe("0.1.99");
    const query = apk.slice(APK.length);
    expect([await status(APK, {}, query), await status(EXE, {}, query), await status(APK, {}, `${query}x`), await status(APK, {}, "?pass=9999999999999.x")]).toEqual([200, 401, 401, 401]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 16 * 60_000);
    expect(await status(APK, {}, query)).toBe(401);
  });
});
