import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as readSettings, POST as saveSettings } from "../../app/api/admin/settings/route";
import { POST as webhook } from "../../app/api/telegram/webhook/route";
import { ADMIN_COOKIE, signAdminSession } from "../admin";
import { DEFAULT_CONTACTS, contactIssue, normalizeContact, supportUrl } from "../contacts";
import { offerCopy, refundCopy } from "../legal-copy";
import { DEFAULT_OFFER } from "../offer";
import { readSetting, resetPlatformSettingsForTests } from "../platform-settings";
import { resetRateLimitsForTests } from "../rate-limit";
import { siteContacts } from "../site-contacts";
import { notifyOwner } from "../telegram-bot";

const TOKEN = "123456789:AAExampleExampleExampleExampleExample";
const OWNER = 5001;
const SHOP = 7002;
const calls: Array<{ method: string; body: Record<string, any> }> = [];
let server: Server;

/** Вместо Telegram: запоминает, что ему прислали. */
beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const [, bot, method] = (req.url ?? "").split("/");
      const good = bot === `bot${TOKEN}`;
      calls.push({ method: method!, body: JSON.parse(raw || "{}") });
      const result = method === "getMe" ? { id: 1, username: "marketpro_test_bot", first_name: "MarketPro" } : method === "getWebhookInfo" ? { url: "x" } : true;
      res.end(JSON.stringify(good ? { ok: true, result } : { ok: false, error_code: 401 }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterAll(() => void server.close());
beforeEach(async () => {
  await resetPlatformSettingsForTests();
  resetRateLimitsForTests();
  calls.length = 0;
  vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
  vi.stubEnv("APP_URL", "https://shop.test");
  vi.stubEnv("TELEGRAM_API_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterEach(() => vi.unstubAllEnvs());

const admin = (body?: unknown, cookie = `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`) =>
  new Request("https://shop.test/api/admin/settings", { method: body ? "POST" : "GET", headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => [c.body.chat_id, c.body.text] as [number, string]);
let secret = "";
const connect = async () => {
  const res = await saveSettings(admin({ action: "bot.connect", token: TOKEN, locale: "ru" }));
  expect(res.status).toBe(200);
  secret = calls.find((c) => c.method === "setWebhook")!.body.secret_token;
  return (await res.json()) as { bot: { linkUrl: string; linked: boolean } };
};
const say = (from: number, text?: string, reply?: string, header = secret) =>
  webhook(
    new Request("https://shop.test/api/telegram/webhook", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": header },
      body: JSON.stringify({ message: { message_id: 9, chat: { id: from, type: "private" }, from: { id: from, first_name: from === OWNER ? "Босс" : "Ани" }, text, reply_to_message: reply ? { text: reply } : undefined } }),
    })
  );
const link = async () => {
  const { bot } = await connect();
  await say(OWNER, `/start ${new URL(bot.linkUrl).searchParams.get("start")}`);
};

describe("site contacts", () => {
  it("never shows an invented phone and accepts a Telegram link or a name", () => {
    expect(supportUrl({ ...DEFAULT_CONTACTS, telegram: "" })).toMatch(/^mailto:/);
    expect(normalizeContact("telegram", "https://t.me/My_Shop?x=1")).toBe("@My_Shop");
    expect(normalizeContact("bankAccount", "1570 0964 6066 4600")).toBe("1570096460664600");
    expect(contactIssue("phone", "")).toBeNull();
    expect(contactIssue("phone", "позвони")).toBe("invalid");
    expect(contactIssue("tin", "")).toBe("required");
    expect(offerCopy("ru").body.join(" ")).not.toMatch(/WhatsApp|000000|undefined|, ,|\(\s*,/);
  });

  it("is changed only by the platform owner and reaches the offer", async () => {
    expect((await readSettings(admin(undefined, ""))).status).toBe(403);
    expect((await saveSettings(admin({ action: "contacts", contacts: { phone: "+374 99 112233" } }, ""))).status).toBe(403);
    expect((await saveSettings(admin({ action: "contacts", contacts: { tin: "12" } }))).status).toBe(400);
    expect((await saveSettings(admin({ action: "contacts", contacts: { phone: "+374 99 112233", telegram: "t.me/real_support" } }))).status).toBe(200);
    const contacts = await siteContacts();
    expect(contacts).toMatchObject({ phone: "+374 99 112233", telegram: "@real_support", tin: DEFAULT_CONTACTS.tin });
    const offer = DEFAULT_OFFER;
    const plans = [{ nameHy: "Մեկ", nameRu: "Один", priceAmd: 4500, maxTerminals: 2, maxBranches: 1 }];
    for (const text of [offerCopy("ru", { contacts, plans, offer }), refundCopy("ru", { contacts, plans, offer })].map((doc) => doc.body.join(" "))) {
      expect(text).toContain("+374 99 112233");
      expect(text).toContain("4 500");
    }
  });
});

describe("telegram bot", () => {
  it("refuses a wrong token and never gives the right one back", async () => {
    expect((await saveSettings(admin({ action: "bot.connect", token: "123456789:BBExampleExampleExampleExampleExample" }))).status).toBe(400);
    expect(await readSetting("telegram-bot")).toBeNull();
    await connect();
    expect(calls.find((c) => c.method === "setWebhook")!.body.url).toBe("https://shop.test/api/telegram/webhook");
    expect(await (await readSettings(admin())).text()).not.toContain(TOKEN);
    expect(JSON.stringify(await readSetting("telegram-bot"))).not.toContain(TOKEN.split(":")[1]);
  });

  it("belongs to whoever opened the one-time link and ignores forged requests", async () => {
    const { bot } = await connect();
    const code = new URL(bot.linkUrl).searchParams.get("start")!;
    expect((await say(SHOP, `/start ${code}`, undefined, "forged")).status).toBe(403);
    expect((await siteContacts()).telegram).toBe("@marketpro_am");
    await say(SHOP, "/start wrong-code");
    await say(OWNER, `/start ${code}`);
    await say(SHOP, `/start ${code}`);
    expect((await readSetting<{ ownerChatId: number }>("telegram-bot"))!.ownerChatId).toBe(OWNER);
    expect((await siteContacts()).telegram).toBe("@marketpro_test_bot");
  });

  it("carries a question to the owner and the answer back to the right shop", async () => {
    await link();
    calls.length = 0;
    await say(SHOP, "Не печатает чек #id999999");
    const [toOwner, toShop] = sent();
    expect(toOwner![0]).toBe(OWNER);
    expect(toOwner![1]).toMatch(/Не печатает чек[\s\S]*#id7002$/);
    expect(toShop![0]).toBe(SHOP);
    calls.length = 0;
    await say(OWNER, "Включите ՀԴՄ", toOwner![1]);
    expect(calls).toEqual([{ method: "copyMessage", body: { chat_id: SHOP, from_chat_id: OWNER, message_id: 9 } }]);
    calls.length = 0;
    await say(OWNER, "ответ без адресата");
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![0]).toBe(OWNER);
  });

  it("tells the owner about chosen events only and stops after disconnecting", async () => {
    await link();
    calls.length = 0;
    await notifyOwner((t) => t("bot.newStore"), "newStore");
    expect(sent()).toEqual([[OWNER, "Новый магазин"]]);
    await saveSettings(admin({ action: "bot.update", events: { newStore: false } }));
    calls.length = 0;
    await notifyOwner((t) => t("bot.newStore"), "newStore");
    await saveSettings(admin({ action: "bot.disconnect" }));
    expect(calls.map((c) => c.method)).not.toContain("sendMessage");
    expect((await say(SHOP, "есть кто?")).status).toBe(403);
    expect((await siteContacts()).telegram).toBe("@marketpro_am");
  });

  it("warns the owner when payment details change", async () => {
    await link();
    calls.length = 0;
    await saveSettings(admin({ action: "contacts", contacts: { bankAccount: "1570096460664601" } }));
    expect(sent()[0]![1]).toMatch(/реквизиты/);
  });
});
