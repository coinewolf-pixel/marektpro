import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MailMessage } from "../mailer";

const mails: MailMessage[] = [];
let broken = "";
vi.mock("../mailer", async (original) => ({
  ...(await original<typeof import("../mailer")>()),
  mailConfigured: async () => broken !== "off",
  sendMail: async (message: MailMessage) => {
    if (broken) throw new Error("ECONNREFUSED");
    mails.push(message);
  },
}));

const { createInvoice, registerStore, getSubscription, recordPayment } = await import("../domain");
const { confirmPayment } = await import("../payments");
const { listLetters, queueLetter, sendDueLetters } = await import("../letters");
const { listAdminPayments } = await import("../admin");
const { formatDate } = await import("../format");

const MINUTE = 60_000;
let n = 0;
async function shop() {
  n += 1;
  const email = `letters${n}@shop.am`;
  const { user } = await registerStore({
    storeName: `Letters ${n}`, ownerName: "Anna", phone: `0977${String(n).padStart(5, "0")}`, email, password: "secret12",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: String(40000000 + n),
  });
  return { storeId: user.storeId, organizationId: user.organizationId, email };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 60));
/** Первая попытка идёт сама по себе: ждём её итога, а не времени, на медленной машине оно разное. */
const refused = (billNo: string) => vi.waitFor(async () => expect((await listLetters()).get(billNo)?.error).toBeTruthy(), { timeout: 5000 });

beforeEach(() => {
  mails.length = 0;
  broken = "";
});
afterEach(() => vi.restoreAllMocks());

describe("letters about orders and payments", () => {
  it("tells the shop that it has paid and until when the service works", async () => {
    const a = await shop();
    const invoice = await createInvoice(a.organizationId, "start", "bank");
    await confirmPayment(invoice.billNo, { method: "bank" });
    await vi.waitFor(() => expect(mails).toHaveLength(1), { timeout: 5000 });
    const end = formatDate((await getSubscription(a.organizationId))!.currentPeriodEnd);
    expect(mails[0]!.to).toBe(a.email);
    expect(mails[0]!.text).toContain(`MarketPro работает до ${end}`);
    expect(mails[0]!.text).toMatch(new RegExp(`Оплаченный срок: \\d\\d\\.\\d\\d\\.\\d{4} – ${end.replaceAll(".", "\\.")}`));
    await settled();
    // второе подтверждение того же счёта второго письма не даёт
    await confirmPayment(invoice.billNo);
    await sendDueLetters(Date.now() + 60 * MINUTE);
    expect(mails).toHaveLength(1);
    const row = (await listAdminPayments()).find((p) => p.billNo === invoice.billNo)!;
    expect(row.letter).toMatchObject({ waits: false, error: null });
    expect(row.letter!.sentAt).toBeTruthy();
  });

  it("keeps the letter until the mail server answers, and the payment does not wait for it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = await shop();
    const invoice = await createInvoice(a.organizationId, "start", "bank");
    broken = "down";
    await confirmPayment(invoice.billNo, { method: "bank" });
    expect((await getSubscription(a.organizationId))!.status).toBe("active");
    await vi.waitFor(async () => expect((await listLetters()).get(invoice.billNo)).toMatchObject({ kind: "paid", tries: 1, error: "mail_failed", sentAt: null }), { timeout: 5000 });
    expect((await listAdminPayments()).find((p) => p.billNo === invoice.billNo)!.letter).toMatchObject({ waits: true, sentAt: null });
    // рано: пауза ещё не прошла
    broken = "";
    expect(await sendDueLetters(Date.now())).toBe(0);
    expect(await sendDueLetters(Date.now() + 2 * MINUTE)).toBe(1);
    expect(mails.filter((m) => m.to === a.email)).toHaveLength(1);
  });

  it("gives up after three days and says so in the admin", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = await shop();
    const invoice = await createInvoice(a.organizationId, "start", "bank");
    broken = "off";
    await queueLetter(invoice.billNo, "order");
    await refused(invoice.billNo);
    let now = Date.now();
    for (let i = 0; i < 12; i += 1) await sendDueLetters((now += 25 * 60 * MINUTE));
    const letter = (await listLetters()).get(invoice.billNo)!;
    expect(letter).toMatchObject({ kind: "order", nextAt: null, error: "mail_off", sentAt: null });
    expect(letter.tries).toBe(10);
    expect((await listAdminPayments()).find((p) => p.billNo === invoice.billNo)!.letter).toMatchObject({ waits: false, error: "mail_off" });
  });

  it("does not send one letter twice when two passes meet, and sends nothing for a free extension", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = await shop();
    const invoice = await createInvoice(a.organizationId, "start", "bank");
    broken = "down";
    await queueLetter(invoice.billNo, "order");
    await refused(invoice.billNo);
    broken = "";
    const later = Date.now() + 2 * MINUTE;
    const sent = await Promise.all([sendDueLetters(later), sendDueLetters(later), sendDueLetters(later)]);
    expect(sent.reduce((x, y) => x + y, 0)).toBe(1);
    expect(mails.filter((m) => m.to === a.email)).toHaveLength(1);
    const b = await shop();
    const free = await recordPayment({ storeId: b.storeId, planId: "start", months: 1, amountAmd: 0, method: "free" });
    await settled();
    expect((await listLetters()).has(free.billNo)).toBe(false);
  });
});
