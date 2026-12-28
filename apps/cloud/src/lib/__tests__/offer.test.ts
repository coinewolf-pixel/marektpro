import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as adminPlans } from "../../app/api/admin/plans/route";
import { GET as publicPlans } from "../../app/api/plans/route";
import { ADMIN_COOKIE, listAdminPayments, listTariffPlans, signAdminSession } from "../admin";
import { offerCopy, refundCopy } from "../legal-copy";
import { legalPlans } from "../legal-context";
import { DEFAULT_CONTACTS } from "../contacts";
import { limitsForStore } from "../normalize";
import { createInvoice, ensureInvoice, getInvoiceByBillNo, getSubscription, listInvoices, markInvoicePaid, ownerNotices, recordPayment, registerStore } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { DEFAULT_OFFER, perDayAmd, periodDays, quote, type YearOffer } from "../offer";
import { mutateDb, readDb } from "../persistence";
import { resetPlatformSettingsForTests } from "../platform-settings";
import { emptyDatabase } from "../types";

const DAY = 86_400_000;
const start = { priceAmd: 4900, extraTillAmd: 0 };
const pro = { priceAmd: 9900, extraTillAmd: 2900 };
const network = { priceAmd: 14900, extraTillAmd: 2900 };
const during = Date.parse("2027-01-13T23:59:00+04:00");
const after = Date.parse("2027-01-14T00:00:00+04:00");

let seq = 0;
async function shop() {
  const n = ++seq;
  return registerStore({
    storeName: `Խանութ ${n}`, ownerName: "Owner", phone: `0944${String(n).padStart(5, "0")}`, email: `offer${n}@shop.am`, password: "secret1",
    taxRegime: "turnover", defaultDep: 1, consent: true, tin: String(40000000 + n),
  });
}
const limits = async (storeId: string) => limitsForStore(await readDb({ store: storeId }), storeId);
const saveOffer = (offer: unknown) =>
  adminPlans(new Request("https://shop.test/api/admin/plans", { method: "POST", headers: { cookie: `${ADMIN_COOKIE}=${signAdminSession("boss@example.com")}`, "content-type": "application/json" }, body: JSON.stringify({ offer }) }));

describe("price formula", () => {
  it("gives at least 30% off a year until the end of 13 January in Yerevan", () => {
    for (const [plan, year, full] of [[start, 41_000, 58_800], [pro, 83_000, 118_800], [network, 125_000, 178_800]] as const) {
      const price = quote(plan, 12, 0, DEFAULT_OFFER, during);
      expect(price).toMatchObject({ amountAmd: year, fullAmd: full, promo: true });
      expect(price.savedAmd / price.fullAmd).toBeGreaterThanOrEqual(0.3);
    }
  });

  it("returns to twelve months for the price of ten the next second", () => {
    expect([start, pro, network].map((p) => quote(p, 12, 0, DEFAULT_OFFER, after).amountAmd)).toEqual([49_000, 99_000, 149_000]);
    expect(quote(start, 12, 0, DEFAULT_OFFER, after)).toMatchObject({ promo: false, validUntil: null });
  });

  it("adds every extra till and never discounts a single month", () => {
    expect(quote(network, 1, 2, DEFAULT_OFFER, during)).toMatchObject({ amountAmd: 14_900 + 2 * 2_900, savedAmd: 0, promo: false });
    expect(quote(network, 12, 1, DEFAULT_OFFER, during).amountAmd).toBe(149_000);
  });

  it("does not let a weak promo cost more than the usual year", () => {
    const weak: YearOffer = { yearMonths: 10, promo: { enabled: true, percent: 5, until: "2027-01-13" } };
    expect(quote(start, 12, 0, weak, during)).toMatchObject({ amountAmd: 49_000, promo: false });
  });

  it("counts 30 days a month and 365 days a year", () => {
    expect([1, 3, 12, 24].map(periodDays)).toEqual([30, 90, 365, 730]);
    expect(perDayAmd(41_000, 12)).toBe(112);
  });
});

describe("paying for a year", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2027-01-10T12:00:00+04:00") });
    vi.stubEnv("SUPER_ADMIN_EMAILS", "boss@example.com");
    await resetFileStoreForTestsAsync(emptyDatabase());
    await resetPlatformSettingsForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("starts the paid year after the free days and opens the extra tills", async () => {
    const { organizationId, storeId } = await shop();
    const trialEnd = Date.parse((await getSubscription(organizationId))!.trialEndsAt);
    const invoice = await createInvoice(organizationId, { planId: "network", months: 12, extraTills: 2 }, "bank");
    expect(invoice).toMatchObject({ amountAmd: quote(network, 12, 2, DEFAULT_OFFER).amountAmd, months: 12, extraTills: 2, validUntil: "2027-01-16T19:59:59.999Z" });
    expect(await limits(storeId)).toMatchObject({ maxBranches: 1, maxTerminals: 1 });
    await markInvoicePaid(invoice.billNo, null);
    const sub = (await getSubscription(organizationId))!;
    expect(sub).toMatchObject({ status: "active", planId: "network", extraTills: 2 });
    expect(Math.round((Date.parse(sub.currentPeriodEnd) - trialEnd) / DAY)).toBe(365);
    expect(await limits(storeId)).toMatchObject({ maxBranches: 3, maxTerminals: 5 });
  });

  it("keeps one bill per choice and stops the promo bill three days after the promo", async () => {
    const { organizationId } = await shop();
    const year = await createInvoice(organizationId, { planId: "start", months: 12, extraTills: 0 }, "bank");
    expect((await createInvoice(organizationId, { planId: "start", months: 12, extraTills: 0 }, "idram")).billNo).toBe(year.billNo);
    vi.setSystemTime(Date.parse("2027-01-15T12:00:00+04:00"));
    expect((await getInvoiceByBillNo(year.billNo))!.status).toBe("pending");
    vi.setSystemTime(Date.parse("2027-01-17T12:00:00+04:00"));
    expect((await getInvoiceByBillNo(year.billNo))!.status).toBe("cancelled");
    expect((await listInvoices(organizationId))[0]!.status).toBe("cancelled");
    expect((await listAdminPayments())[0]!.status).toBe("cancelled");
    const next = await createInvoice(organizationId, { planId: "start", months: 12, extraTills: 0 }, "bank");
    expect(next).toMatchObject({ amountAmd: 49_000, validUntil: null });
    expect(next.billNo).not.toBe(year.billNo);
  });

  it("renews with the same term and tills, and leaves the shop's own choice alone", async () => {
    const { organizationId } = await shop();
    await markInvoicePaid((await createInvoice(organizationId, { planId: "pro", months: 12, extraTills: 1 }, "bank")).billNo, null);
    vi.setSystemTime(Date.parse("2028-01-20T12:00:00+04:00"));
    const renewal = await ensureInvoice(organizationId, "pro");
    expect(renewal).toMatchObject({ created: true, invoice: { months: 12, extraTills: 1, amountAmd: 128_000 } });
    const other = await shop();
    const chosen = await createInvoice(other.organizationId, { planId: "network", months: 12, extraTills: 0 }, "bank");
    expect(await ensureInvoice(other.organizationId, "start")).toMatchObject({ created: false, invoice: { billNo: chosen.billNo } });
  });

  it("refuses a plan smaller than the shop already uses, in words", async () => {
    const { organizationId, storeId } = await shop();
    await mutateDb((db) => {
      const branch = db.branches.find((b) => b.storeId === storeId)!;
      const till = db.terminals.find((t) => t.storeId === storeId)!;
      till.deviceId = "pc-1";
      for (let i = 2; i <= 4; i += 1) db.terminals.push({ ...till, id: `${storeId}-t${i}`, publicId: `TM-${storeId.slice(0, 6)}-${i}`, code: `TM-${storeId.slice(0, 6)}-${i}`, bindToken: `${storeId}-b${i}`, deviceId: `pc-${i}`, branchId: branch.id });
    });
    await expect(createInvoice(organizationId, { planId: "start", months: 1, extraTills: 0 }, "bank")).rejects.toMatchObject({ message: "too_many_tills", messageRu: expect.stringContaining("Подключено касс: 4, а выбрано 1") });
    await expect(createInvoice(organizationId, { planId: "pro", months: 1, extraTills: 0 }, "bank")).rejects.toThrow("too_many_tills");
    expect(await createInvoice(organizationId, { planId: "pro", months: 1, extraTills: 1 }, "bank")).toMatchObject({ amountAmd: 12_800 });
  });

  it("does not accept odd terms or extra tills where they are not sold", async () => {
    const { organizationId } = await shop();
    await expect(createInvoice(organizationId, { planId: "start", months: 7, extraTills: 0 }, "bank")).rejects.toThrow("invalid_months");
    await expect(createInvoice(organizationId, { planId: "start", months: 1, extraTills: 1 }, "bank")).rejects.toThrow("invalid_tills");
    await expect(createInvoice(organizationId, { planId: "pro", months: 1, extraTills: -1 }, "bank")).rejects.toThrow("invalid_tills");
    await expect(createInvoice(organizationId, { planId: "pro", months: 1, extraTills: 1.5 }, "bank")).rejects.toThrow("invalid_tills");
  });

  it("counts a year taken by hand as 365 days and keeps the bought tills", async () => {
    const { organizationId, storeId } = await shop();
    const from = Date.parse((await getSubscription(organizationId))!.currentPeriodEnd);
    await recordPayment({ storeId, planId: "pro", months: 12, amountAmd: 100_000, method: "cash", extraTills: 1 });
    expect(Math.round((Date.parse((await getSubscription(organizationId))!.currentPeriodEnd) - from) / DAY)).toBe(365);
    await recordPayment({ storeId, planId: "pro", months: 1, amountAmd: 12_800, method: "cash" });
    expect(await limits(storeId)).toMatchObject({ maxTerminals: 4 });
  });

  it("reminds the owner about the promo until a year is paid", async () => {
    const { organizationId } = await shop();
    expect((await ownerNotices(organizationId)).promo).toMatchObject({ percent: 30, amountAmd: 41_000, fullAmd: 58_800 });
    await markInvoicePaid((await createInvoice(organizationId, { planId: "start", months: 12, extraTills: 0 }, "bank")).billNo, null);
    expect((await ownerNotices(organizationId)).promo).toBeNull();
  });

  it("lets the platform owner change the terms, and the site, the offer and the bills follow", async () => {
    expect((await saveOffer({ yearMonths: 11, promo: { enabled: true, percent: 120, until: "2027-01-13" } })).status).toBe(400);
    expect((await saveOffer({ yearMonths: 11, promo: { enabled: true, percent: 20, until: "2027-02-31" } })).status).toBe(400);
    expect((await saveOffer({ yearMonths: 11, promo: { enabled: true, percent: 50, until: "2027-01-31" } })).status).toBe(200);
    const { organizationId } = await shop();
    expect(await createInvoice(organizationId, { planId: "start", months: 12, extraTills: 0 }, "bank")).toMatchObject({ amountAmd: 29_000 });
    const context = { contacts: DEFAULT_CONTACTS, ...(await legalPlans()) };
    for (const locale of ["hy", "ru"] as const) {
      const text = offerCopy(locale, context).body.join("\n");
      expect(text).toContain("50%");
      expect(text).toContain("31.01.2027");
      expect(refundCopy(locale, context).body.join("\n")).toContain("12");
    }
    vi.setSystemTime(Date.parse("2027-02-01T00:00:01+04:00"));
    expect(((await (await publicPlans()).json()) as { offer: YearOffer }).offer).toMatchObject({ yearMonths: 11, promo: { enabled: false } });
    expect(offerCopy("ru", { contacts: DEFAULT_CONTACTS, ...(await legalPlans()) }).body.join("\n")).not.toContain("50%");
  });

  it("sells three plans at the agreed prices", async () => {
    expect((await listTariffPlans(true)).map((p) => [p.code, p.priceAmd, p.maxBranches, p.maxTerminals, p.extraTillAmd])).toEqual([
      ["start", 4900, 1, 1, 0],
      ["pro", 9900, 1, 3, 2900],
      ["network", 14900, 3, 3, 2900],
    ]);
  });
});
