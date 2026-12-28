import { describe, expect, it } from "vitest";
import { findTool, supportContacts } from "../main/remote-help";
import type { MarketProDb } from "../main/db";

const env = { "ProgramFiles(x86)": "C:/PF86", ProgramFiles: "C:/PF", APPDATA: "C:/me" };

function memory(): MarketProDb {
  const meta = new Map<string, string>();
  return { getMeta: (key: string) => meta.get(key) ?? "", setMeta: (key: string, value: string) => void meta.set(key, value) } as unknown as MarketProDb;
}
const answer = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;
const offline = (async () => {
  throw new Error("offline");
}) as unknown as typeof fetch;

describe("remote help", () => {
  it("finds the installed program and nothing else", () => {
    expect(findTool("anydesk", env, (path) => path === "C:/PF/AnyDesk/AnyDesk.exe")).toBe("C:/PF/AnyDesk/AnyDesk.exe");
    expect(findTool("anydesk", env, () => false)).toBeNull();
    expect(findTool("cmd" as never, env, () => true)).toBeNull();
  });
  it("keeps the last known contacts for the day the internet is down", async () => {
    const db = memory();
    expect(await supportContacts(db, "https://shop.test", offline)).toEqual({ phone: "", whatsapp: "", telegram: "", email: "" });
    const contacts = { phone: "+374 10 000000", whatsapp: "", telegram: "@shop_help", email: "help@shop.test" };
    expect(await supportContacts(db, "https://shop.test/", answer({ ...contacts, extra: 1 }))).toEqual(contacts);
    expect(await supportContacts(db, "https://shop.test", offline)).toEqual(contacts);
    expect(await supportContacts(db, "https://shop.test", answer({}, false))).toEqual(contacts);
  });
});
