import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mails: Array<{ to: string; subject: string; text: string }> = [];
let mailFails = false;
vi.mock("../mailer", async (original) => ({
  ...(await original<typeof import("../mailer")>()),
  mailConfigured: async () => true,
  sendMail: vi.fn(async (m: { to: string; subject: string; text: string }) => {
    if (mailFails) throw new Error("smtp down");
    if (m.subject.includes("изменение цены")) mails.push(m);
  }),
}));

const { cancelPlanRaise, listTariffPlans, upsertTariffPlan } = await import("../admin");
const { createInvoice, markInvoicePaid, ownerNotices, registerStore } = await import("../domain");
const { resetFileStoreForTestsAsync } = await import("../file-store");
const { offerCopy } = await import("../legal-copy");
const { resetPlatformSettingsForTests } = await import("../platform-settings");
const { NOTICE_DAYS, changePrice, raiseDate } = await import("../price-change");
const { sendPriceNotices } = await import("../price-notices");
const { emptyDatabase } = await import("../types");

const DAY = 86_400_000;
const NOW = Date.parse("2027-02-10T15:30:00+04:00");
const EFFECT = "2027-02-24T20:00:00.000Z"; // 25 февраля, полночь по Еревану

let seq = 0;
async function shop() {
  const n = ++seq;
  const reg = await registerStore({
    storeName: `Խանութ ${n}`, ownerName: "Owner", phone: `0933${String(n).padStart(5, "0")}`, email: `raise${n}@shop.am`, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: String(50000000 + n),
  });
  return { ...reg, email: `raise${n}@shop.am` };
}
const plan = async (code: string) => (await listTariffPlans()).find((p) => p.code === code)!;
const edit = async (code: string, patch: object) => upsertTariffPlan({ ...(await plan(code)), ...patch });

describe("raising a price", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    await resetFileStoreForTestsAsync(emptyDatabase());
    await resetPlatformSettingsForTests();
    mails.length = 0;
    mailFails = false;
  });
  afterEach(() => vi.useRealTimers());

  it("never gives a shop less than 14 days", () => {
    for (let hour = 0; hour < 48; hour += 1) {
      const now = NOW + hour * 3_600_000;
      const wait = Date.parse(raiseDate(now)) - now;
      expect(wait).toBeGreaterThanOrEqual(NOTICE_DAYS * DAY);
      expect(wait).toBeLessThan((NOTICE_DAYS + 1) * DAY);
    }
    expect(raiseDate(NOW)).toBe(EFFECT);
  });

  it("only announces a higher price, and it starts on the promised day", async () => {
    const { organizationId } = await shop();
    await edit("start", { priceAmd: 5900 });
    expect(await plan("start")).toMatchObject({ priceAmd: 2900, nextPriceAmd: 5900, nextPriceAt: EFFECT });
    expect((await ownerNotices(organizationId)).raise).toEqual({ at: EFFECT, oldAmd: 2900, newAmd: 5900 });
    expect(await createInvoice(organizationId, "start", "bank")).toMatchObject({ amountAmd: 2900 });

    vi.setSystemTime(Date.parse(EFFECT) - 1000);
    expect((await plan("start")).priceAmd).toBe(2900);
    vi.setSystemTime(Date.parse(EFFECT));
    expect(await plan("start")).toMatchObject({ priceAmd: 5900, nextPriceAmd: null, nextPriceAt: null, updatedAt: EFFECT });
    expect((await ownerNotices(organizationId)).raise).toBeNull();
    expect(await createInvoice(organizationId, "start", "bank")).toMatchObject({ amountAmd: 5900 });
  });

  it("lowers a price at once and keeps an announced raise when other fields are edited", async () => {
    await edit("pro", { extraTillAmd: 3900 });
    await edit("pro", { nameRu: "До трёх касс" });
    expect(await plan("pro")).toMatchObject({ nameRu: "До трёх касс", extraTillAmd: 2900, nextExtraTillAmd: 3900, nextPriceAt: EFFECT });
    await edit("pro", { priceAmd: 8900 });
    expect(await plan("pro")).toMatchObject({ priceAmd: 8900, nextPriceAmd: null, nextExtraTillAmd: 3900 });
    await cancelPlanRaise("pro");
    expect(await plan("pro")).toMatchObject({ extraTillAmd: 2900, nextExtraTillAmd: null, nextPriceAt: null });
  });

  it("does not move the promised day when the same price is saved again", () => {
    const row = { priceAmd: 100, extraTillAmd: 0, nextPriceAmd: null, nextExtraTillAmd: null, nextPriceAt: null };
    changePrice(row, { priceAmd: 200 }, NOW);
    changePrice(row, { priceAmd: 200 }, NOW + 5 * DAY);
    expect(row.nextPriceAt).toBe(EFFECT);
    changePrice(row, { priceAmd: 300 }, NOW + 5 * DAY);
    expect(row.nextPriceAt).toBe(raiseDate(NOW + 5 * DAY));
  });

  it("tells only the shops that will pay more, once each", async () => {
    const [start, one, two] = [await shop(), await shop(), await shop()];
    await markInvoicePaid((await createInvoice(one.organizationId, { planId: "pro", months: 1, extraTills: 0 }, "bank")).billNo, null);
    await markInvoicePaid((await createInvoice(two.organizationId, { planId: "pro", months: 1, extraTills: 2 }, "bank")).billNo, null);
    await edit("pro", { extraTillAmd: 3900 });
    expect((await ownerNotices(start.organizationId)).raise).toBeNull();
    expect((await ownerNotices(one.organizationId)).raise).toBeNull();
    expect((await ownerNotices(two.organizationId)).raise).toMatchObject({ oldAmd: 15_700, newAmd: 17_700 });

    mailFails = true;
    expect(await sendPriceNotices()).toBe(0);
    mailFails = false;
    expect(await sendPriceNotices()).toBe(1);
    expect(await sendPriceNotices()).toBe(0);
    expect(mails.map((m) => m.to)).toEqual([two.email]);
    expect(mails[0]!.text).toContain("25 февраля");
    expect(mails[0]!.text).toContain("փետրվարի 25");
    expect(mails[0]!.text.replace(/\s/g, " ")).toContain("17 700 ֏ в месяц вместо 15 700 ֏");
  });

  it("promises the notice in the public offer", () => {
    expect(offerCopy("ru").body.join("\n")).toContain("не позднее чем за 14 дней");
    expect(offerCopy("hy").body.join("\n")).toContain("առնվազն 14 օր առաջ");
  });
});
