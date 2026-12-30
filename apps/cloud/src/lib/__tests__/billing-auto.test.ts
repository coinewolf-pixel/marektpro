import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Mail = { to: string; subject: string; text: string; attachments?: Array<{ filename: string; content: Uint8Array }> };
const mails: Mail[] = [];
const paidMails: Mail[] = [];
let mailFails = false;
vi.mock("../mailer", async (original) => ({
  ...(await original<typeof import("../mailer")>()),
  mailConfigured: async () => true,
  sendMail: vi.fn(async (m: Mail) => {
    if (mailFails) throw new Error("smtp down");
    if (m.subject.includes("Оплачен")) paidMails.push(m);
    else if (/счёт/i.test(m.subject)) mails.push(m);
  }),
}));

const { POST: idramCallback } = await import("../../app/api/billing/idram/callback/route");
const { GET: idramReturn } = await import("../../app/api/billing/idram/return/route");
const { GET: invoicePage } = await import("../../app/api/billing/invoice/route");
const { POST: webhook } = await import("../../app/api/telegram/webhook/route");
const { GET: readSettings, POST: saveSettings } = await import("../../app/api/admin/settings/route");
const { ADMIN_COOKIE, signAdminSession } = await import("../admin");
const { POST: adminPayments } = await import("../../app/api/admin/payments/route");
const { noticeStage, runBillingCycle, saveBillingAuto } = await import("../billing-auto");
const { renderInvoiceMail } = await import("../invoice-mail");
const { billingReminder, createInvoice, getInvoiceByBillNo, getStore, getSubscription, listInvoices, markInvoicePaid, registerStore, setStoreStatus } = await import("../domain");
const { resetFileStoreForTestsAsync } = await import("../file-store");
const { buildIdramChecksum, idramConfig } = await import("../idram");
const { mutateDb, readDb } = await import("../persistence");
const { readSetting, resetPlatformSettingsForTests } = await import("../platform-settings");
const { DEFAULT_CONTACTS } = await import("../contacts");
const { SESSION_COOKIE, signSession } = await import("../session");
const { POST: orderFromCabinet } = await import("../../app/api/billing/route");
const { emptyDatabase } = await import("../types");

const DAY = 86_400_000;
const TOKEN = "123456789:AAExampleExampleExampleExampleExample";
const OWNER = 5001;
const calls: Array<{ method: string; body: Record<string, any> }> = [];

let seq = 0;
async function shop() {
  const n = ++seq;
  return registerStore({
    storeName: `Խանութ ${n}`, ownerName: "Owner", phone: `0988${String(n).padStart(5, "0")}`, email: `b${n}@shop.am`, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: String(30000000 + n),
  });
}
/** Конец срока через столько-то дней от «сейчас» теста. */
const endsIn = (organizationId: string, days: number, status: "trial" | "active" = "active") =>
  mutateDb((db) => {
    const sub = db.subscriptions.find((s) => s.organizationId === organizationId)!;
    sub.status = status;
    sub.trialEndsAt = sub.currentPeriodEnd = new Date(Date.now() + days * DAY).toISOString();
  });
const admin = (body?: unknown) =>
  new Request("https://shop.test/api/admin/settings", { method: body ? "POST" : "GET", headers: { cookie: `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  await resetFileStoreForTestsAsync(emptyDatabase());
  await resetPlatformSettingsForTests();
  mails.length = 0;
  paidMails.length = 0;
  calls.length = 0;
  mailFails = false;
  vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
  vi.stubEnv("APP_URL", "https://shop.test");
  vi.stubEnv("IDRAM_REC_ACCOUNT", "");
  vi.stubEnv("IDRAM_SECRET_KEY", "");
  vi.stubEnv("EDP_SECRET_KEY", "");
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    const method = String(url).split("/").pop()!;
    calls.push({ method, body: JSON.parse(init.body || "{}") });
    const result = method === "getMe" ? { id: 1, username: "mp_test_bot", first_name: "MarketPro" } : method === "getWebhookInfo" ? { url: "https://shop.test/api/telegram/webhook", allowed_updates: ["message"] } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("automatic invoices", () => {
  it("does nothing until the owner has checked the requisites and switched it on", async () => {
    const a = await shop();
    await endsIn(a.organizationId, 1);
    expect(await runBillingCycle()).toEqual({ invoiced: 0, mailed: 0, suspended: 0 });
    expect(await listInvoices(a.organizationId)).toHaveLength(0);
  });

  it("issues one invoice before the end and sends each letter once", async () => {
    await saveBillingAuto({ enabled: true });
    const soon = await shop();
    const later = await shop();
    await endsIn(soon.organizationId, 4, "trial");
    await endsIn(later.organizationId, 20);
    expect(await runBillingCycle()).toEqual({ invoiced: 1, mailed: 1, suspended: 0 });
    expect(await runBillingCycle()).toEqual({ invoiced: 0, mailed: 0, suspended: 0 });
    const [invoice] = await listInvoices(soon.organizationId);
    expect(invoice).toMatchObject({ amountAmd: 2900, status: "pending", method: "bank" });
    expect(await listInvoices(later.organizationId)).toHaveLength(0);
    expect(mails[0]!.to).toMatch(/^b\d+@shop\.am$/);
    expect(mails[0]!.text).toContain(invoice!.billNo);
    expect(mails[0]!.text).toContain(DEFAULT_CONTACTS.bankAccount);
    expect(mails[0]!.text).toContain(`Назначение платежа: ${invoice!.billNo}`);
    expect(mails[0]!.attachments![0]!.filename).toBe(`MarketPro-${invoice!.billNo}.pdf`);
    expect(Buffer.from(mails[0]!.attachments![0]!.content).subarray(0, 5).toString()).toBe("%PDF-");
    // последний день, затем льготные дни: по одному письму
    expect(await runBillingCycle(Date.now() + 3.5 * DAY)).toMatchObject({ invoiced: 0, mailed: 1 });
    expect(await runBillingCycle(Date.now() + 3.6 * DAY)).toMatchObject({ mailed: 0 });
    expect(await runBillingCycle(Date.now() + 5 * DAY)).toMatchObject({ mailed: 1 });
    expect(await runBillingCycle(Date.now() + 9 * DAY)).toMatchObject({ mailed: 0, suspended: 0 });
    expect(mails).toHaveLength(3);
    expect(await billingReminder(soon.organizationId)).toMatchObject({ billNo: invoice!.billNo });
    expect(await billingReminder(later.organizationId)).toBeNull();
  });

  it("closes the cabinet only when told to, only after the invoice and the grace days, and opens it on payment", async () => {
    await saveBillingAuto({ enabled: true, suspend: true });
    const { organizationId, storeId } = await shop();
    // срок давно вышел, а счёта ещё не было: сначала счёт и время на оплату
    await endsIn(organizationId, -10);
    expect(await runBillingCycle()).toMatchObject({ invoiced: 1, suspended: 0 });
    expect((await getStore(storeId))!.status).toBe("active");
    expect(await runBillingCycle(Date.now() + 3.1 * DAY)).toMatchObject({ suspended: 1, mailed: 1 });
    expect((await getStore(storeId))!.status).toBe("suspended");
    expect(await runBillingCycle(Date.now() + 4 * DAY)).toEqual({ invoiced: 0, mailed: 0, suspended: 0 });
    const [invoice] = await listInvoices(organizationId);
    await markInvoicePaid(invoice!.billNo, null);
    expect((await getStore(storeId))!.status).toBe("active");
    expect((await getSubscription(organizationId))!.status).toBe("active");
  });

  it("leaves shops alone that a person has closed or that left long ago", async () => {
    await saveBillingAuto({ enabled: true, suspend: true });
    const closed = await shop();
    const gone = await shop();
    await endsIn(closed.organizationId, 2);
    await setStoreStatus(closed.storeId, "suspended");
    await endsIn(gone.organizationId, -60);
    expect(await runBillingCycle()).toEqual({ invoiced: 0, mailed: 0, suspended: 0 });
  });

  it("keeps one open invoice: same number for any way to pay, a new one after a price change, none after payment", async () => {
    const { organizationId } = await shop();
    const bank = await createInvoice(organizationId, "pro", "bank");
    const idram = await createInvoice(organizationId, "pro", "idram");
    expect(idram.billNo).toBe(bank.billNo);
    const other = await createInvoice(organizationId, "start", "bank");
    await mutateDb((db) => void (db.tariffPlans.find((p) => p.code === "pro")!.priceAmd = 9000));
    const dearer = await createInvoice(organizationId, "pro", "bank");
    expect(dearer).toMatchObject({ amountAmd: 9000 });
    expect((await getInvoiceByBillNo(bank.billNo))!.status).toBe("cancelled");
    await markInvoicePaid(dearer.billNo, null);
    expect((await getInvoiceByBillNo(other.billNo))!.status).toBe("cancelled");
    expect((await listInvoices(organizationId)).filter((i) => i.status === "pending")).toHaveLength(0);
  });

  it("tries a failed letter again, but not for ever", async () => {
    await saveBillingAuto({ enabled: true });
    const { organizationId } = await shop();
    await endsIn(organizationId, 4);
    mailFails = true;
    expect(await runBillingCycle()).toMatchObject({ invoiced: 1, mailed: 0 });
    mailFails = false;
    expect(await runBillingCycle()).toMatchObject({ mailed: 1 });
    mailFails = true;
    for (let i = 0; i < 5; i += 1) await runBillingCycle(Date.now() + 3.5 * DAY);
    const notices = (await readSetting<Record<string, { tries: number }>>("billing-notices"))!;
    expect(notices[organizationId]!.tries).toBe(3);
  });

  it("writes the letter in both languages without empty places", () => {
    const invoice = { billNo: "MP1", amountAmd: 2900, months: 1, extraTills: 0, createdAt: "2026-12-29T08:00:00Z" } as never;
    const input = { invoice, store: { name: "Shop <b>", publicId: "MP-ST-1" }, planHy: "Սկիզբ", planRu: "Старт", end: Date.UTC(2027, 0, 10), contacts: DEFAULT_CONTACTS, idram: false };
    for (const stage of ["order", "invoice", "last", "grace", "closed", "paid"] as const) {
      const { text, subject, html, replyTo } = renderInvoiceMail(stage, { ...input, owner: { name: "Anna", locale: null } });
      expect(subject).toContain("MP1");
      expect(text).not.toMatch(/\{|undefined|mail\./);
      expect(text).toMatch(/[Ա-ֆ]/);
      expect(text).toMatch(/[А-я]/);
      expect(text).toContain("Здравствуйте, Anna (Shop <b>)!");
      expect(html).toContain("Anna (Shop &lt;b&gt;)");
      expect(html).not.toContain("<b>)");
      expect(html).not.toMatch(/undefined|mail\.[a-z]/);
      expect(html).toContain(DEFAULT_CONTACTS.tin);
      expect(replyTo).toBe(DEFAULT_CONTACTS.supportEmail);
      // язык магазина известен: письмо на нём одном
      const own = renderInvoiceMail(stage, { ...input, owner: { name: "Shop <b>", locale: "ru" } });
      expect(own.text).not.toContain("Հարգելի");
      expect(own.text).toContain("Здравствуйте, Shop <b>!");
      if (stage === "grace") expect(text).toContain("13.01.2027");
      expect(text.includes(DEFAULT_CONTACTS.bankAccount)).toBe(stage !== "paid");
    }
    expect([6 * DAY, 4 * DAY, DAY / 2, -DAY, -4 * DAY].map(noticeStage)).toEqual([null, "invoice", "last", "grace", null]);
  });
});

describe("money confirmed in Telegram", () => {
  const press = (from: number, data: string, secret: string) =>
    webhook(new Request("https://shop.test/api/telegram/webhook", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify({ callback_query: { id: "1", from: { id: from }, data, message: { message_id: 5, chat: { id: from, type: "private" } } } }),
    }));

  it("opens the shop after two presses of the platform owner and ignores everybody else", async () => {
    const bot = (await (await saveSettings(admin({ action: "bot.connect", token: TOKEN, locale: "ru" }))).json()) as { bot: { linkUrl: string } };
    const hook = calls.find((c) => c.method === "setWebhook")!.body;
    expect(hook.allowed_updates).toContain("callback_query");
    const start = new URL(bot.bot.linkUrl).searchParams.get("start");
    await webhook(new Request("https://shop.test/x", { method: "POST", headers: { "x-telegram-bot-api-secret-token": hook.secret_token }, body: JSON.stringify({ message: { message_id: 1, chat: { id: OWNER, type: "private" }, from: { id: OWNER }, text: `/start ${start}` } }) }));

    await saveBillingAuto({ enabled: true });
    const { organizationId } = await shop();
    await endsIn(organizationId, 3);
    calls.length = 0;
    await runBillingCycle();
    const note = calls.find((c) => c.method === "sendMessage")!.body;
    const [invoice] = await listInvoices(organizationId);
    expect(note.chat_id).toBe(OWNER);
    const pay = note.reply_markup.inline_keyboard[0][0].callback_data as string;
    expect(pay).toBe(`pay:${invoice!.billNo}`);

    const status = async () => (await getInvoiceByBillNo(invoice!.billNo))!.status;
    await press(666, `yes:${invoice!.billNo}`, hook.secret_token);
    expect(await status()).toBe("pending");
    expect((await press(OWNER, `yes:${invoice!.billNo}`, "wrong")).status).toBe(403);
    expect(await status()).toBe("pending");
    await press(OWNER, pay, hook.secret_token);
    expect(await status()).toBe("pending");
    const sure = calls.filter((c) => c.method === "editMessageText").at(-1)!.body;
    await press(OWNER, sure.reply_markup.inline_keyboard[0][0].callback_data, hook.secret_token);
    expect(await status()).toBe("paid");
    const before = (await getSubscription(organizationId))!.currentPeriodEnd;
    await press(OWNER, `yes:${invoice!.billNo}`, hook.secret_token);
    expect((await getSubscription(organizationId))!.currentPeriodEnd).toBe(before);
    expect(calls.filter((c) => c.method === "answerCallbackQuery").length).toBeGreaterThanOrEqual(4);
  });
});

describe("Idram keys from the admin panel", () => {
  const SECRET = "idram-secret-for-test";
  it("are stored encrypted, never returned, and open the shop at once", async () => {
    expect((await saveSettings(admin({ action: "idram.save", recAccount: "abc", secretKey: SECRET }))).status).toBe(400);
    expect((await saveSettings(admin({ action: "idram.save", recAccount: "110000123", secretKey: SECRET }))).status).toBe(200);
    expect(JSON.stringify(await readSetting("idram"))).not.toContain(SECRET);
    const shown = await (await readSettings(admin())).text();
    expect(shown).not.toContain(SECRET);
    expect(JSON.parse(shown).idram).toMatchObject({ enabled: true, recAccount: "110000123", source: "admin", urls: { result: "https://shop.test/api/billing/idram/callback" } });

    const { organizationId, storeId } = await shop();
    await endsIn(organizationId, -5);
    await setStoreStatus(storeId, "suspended");
    const invoice = await createInvoice(organizationId, "start", "idram");
    const post = (fields: Record<string, string>) => idramCallback(new Request("https://shop.test/api/billing/idram/callback", { method: "POST", body: new URLSearchParams(fields) })).then((r) => r.text());
    const base = { EDP_BILL_NO: invoice.billNo, EDP_REC_ACCOUNT: "110000123", EDP_AMOUNT: "2900.00" };
    expect(await post({ ...base, EDP_PRECHECK: "YES" })).toBe("OK");
    const signed = { ...base, EDP_PAYER_ACCOUNT: "200000001", EDP_TRANS_ID: "77", EDP_TRANS_DATE: "28/12/2026" };
    const sum = (secretKey: string) => buildIdramChecksum({ recAccount: "110000123", amount: "2900.00", secretKey, billNo: invoice.billNo, payerAccount: "200000001", transId: "77", transDate: "28/12/2026" });
    expect(await post({ ...signed, EDP_CHECKSUM: sum("чужой ключ") })).toBe("NO");
    expect((await getStore(storeId))!.status).toBe("suspended");
    expect(await post({ ...signed, EDP_CHECKSUM: sum(SECRET) })).toBe("OK");
    expect((await getStore(storeId))!.status).toBe("active");
    expect((await getSubscription(organizationId))!.status).toBe("active");
    expect(await post({ ...base, EDP_PRECHECK: "YES" })).toBe("NO");

    await saveSettings(admin({ action: "idram.remove" }));
    expect((await idramConfig()).enabled).toBe(false);
  });

  it("brings the person back to the cabinet without trusting the address", async () => {
    const { organizationId } = await shop();
    const invoice = await createInvoice(organizationId, "start", "idram");
    const res = await idramReturn(new Request(`https://shop.test/api/billing/idram/return?ok=1&EDP_BILL_NO=${invoice.billNo}`));
    expect([res.status, res.headers.get("location")]).toEqual([303, "https://shop.test/app/billing?paid=1"]);
    expect((await getInvoiceByBillNo(invoice.billNo))!.status).toBe("pending");
  });
});

describe("payment number and letters by hand", () => {
  const act = async (body: object) => {
    const res = await adminPayments(new Request("https://shop.test/api/admin/payments", { method: "POST", headers: { cookie: `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`, "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: res.status, ...((await res.json()) as { error?: string; sentTo?: string }) };
  };

  it("gives every invoice its own short number that is easy to write by hand", async () => {
    const numbers = new Set<string>();
    for (let i = 0; i < 5; i += 1) numbers.add((await createInvoice((await shop()).organizationId, "start", "bank")).billNo);
    expect(numbers.size).toBe(5);
    for (const billNo of numbers) expect(billNo).toMatch(/^MP\d{6}$/);
  });

  it("sends the invoice when the owner asks, thanks once for the payment, and says why a letter did not go", async () => {
    const { organizationId } = await shop();
    const { billNo } = await createInvoice(organizationId, "start", "bank");
    const { status, sentTo } = await act({ action: "send", billNo });
    expect([status, mails.map((m) => m.to)]).toEqual([200, [sentTo]]);
    mailFails = true;
    expect(await act({ action: "send", billNo })).toMatchObject({ status: 502, error: "mail_failed" });
    mailFails = false;
    await act({ action: "confirm", billNo });
    await act({ action: "confirm", billNo });
    const thanks = () => paidMails.filter((m) => m.to === sentTo);
    await vi.waitFor(() => expect(thanks()).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 200));
    expect(thanks()).toHaveLength(1);
    expect(thanks()[0]!.text).toContain("Оплата получена");
    expect(await act({ action: "send", billNo: "MP000000" })).toMatchObject({ status: 404 });
  });
});

describe("invoice for the accountant", () => {
  it("shows the shop its own invoice and nobody else's, with names made safe", async () => {
    const a = await shop();
    const b = await shop();
    await mutateDb((db) => void (db.stores.find((s) => s.id === a.storeId)!.name = "<script>x</script>"));
    const invoice = await createInvoice(a.organizationId, "start", "bank");
    const open = async (who: typeof a, format = "") => {
      const user = (await readDb()).users.find((u) => u.storeId === who.storeId)!;
      return invoicePage(new Request(`https://shop.test/api/billing/invoice?no=${invoice.billNo}&lang=ru&format=${format}`, { headers: { cookie: `mp_session=${signSession({ userId: user.id, storeId: who.storeId, organizationId: who.organizationId, role: "owner" } as never)}` } }));
    };
    const res = await open(a);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain(invoice.billNo);
    expect(html).toContain("2 900");
    expect(html).not.toContain("<script>x");
    expect((await open(b)).status).toBe(404);
    expect((await open(b, "pdf")).status).toBe(404);
    const file = await open(a, "pdf");
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await invoicePage(new Request("https://shop.test/api/billing/invoice?no=1"))).status).toBe(401);
  });
});

describe("order from the cabinet", () => {
  it("sends one letter with the invoice in the language of the shop, however many times the button is pressed", async () => {
    const { user } = await shop();
    const cookie = `${SESSION_COOKIE}=${signSession({ userId: user.id, organizationId: user.organizationId, storeId: user.storeId, role: "owner", name: user.name, exp: Date.now() + DAY })}`;
    const order = () => orderFromCabinet(new Request("https://shop.test/api/billing", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ planId: "start", months: 12, method: "bank", locale: "ru" }) }));
    expect((await order()).status).toBe(200);
    expect((await order()).status).toBe(200);
    await vi.waitFor(() => expect(mails).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 50));
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("Ваш заказ принят");
    expect(mails[0]!.text).not.toContain("Հարգելի");
    expect(mails[0]!.attachments![0]!.filename).toMatch(/^MarketPro-MP\d{6}\.pdf$/);
  });
});
