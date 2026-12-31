import { describe, expect, it, beforeEach } from "vitest";
import path from "node:path";
import { hasPermission } from "@marketpro/shared";
import { CLOUD_I18N } from "../i18n";
import { buildIdramChecksum, verifyIdramChecksum } from "../idram";
import { evaluateSubscription } from "../billing";
import { resetFileStoreForTestsAsync } from "../file-store";
import { ingestSyncEvents, registerStore } from "../domain";
import { requirePermission, stripCost } from "../rbac-http";
import { signSession, SESSION_COOKIE } from "../session";
import { emptyDatabase } from "../types";
import { atgHeadingCount } from "../classifiers";
import { LEGAL } from "../legal-config";
import { DEFAULT_CONTACTS, supportUrl, telegramUrl } from "../contacts";

describe("Gold Cars LLC legal identity", () => {
  it("publishes the owner TIN, Ameriabank account, and Telegram URL from the handle", () => {
    expect(LEGAL.companyNameHy).toBe("«Գոլդ Քարս» ՍՊԸ");
    expect(LEGAL.companyNameRu).toBe("ООО «Голд Карс»");
    expect(LEGAL.tin).toBe("01068488");
    expect(LEGAL.bankNameHy).toBe("«Ամերիաբանկ» ՓԲԸ");
    expect(LEGAL.bankNameRu).toBe("ЗАО «Америабанк»");
    expect(LEGAL.bankAccount).toBe("1570096460664600");
    expect(LEGAL.email).toBe("legal@marketpro.am");
    expect(LEGAL.supportEmail).toBe("support@marketpro.am");
    expect(DEFAULT_CONTACTS).toMatchObject({ phone: "+374 98 172210", whatsapp: "", telegram: "@marketpro_am" });
    expect(supportUrl(DEFAULT_CONTACTS)).toBe("https://t.me/marketpro_am");
    expect(telegramUrl("@other_handle")).toBe("https://t.me/other_handle");
  });
});

describe("HY / RU cloud i18n parity", () => {
  it("has identical non-empty keys", () => {
    const hy = Object.keys(CLOUD_I18N.hy).sort();
    const ru = Object.keys(CLOUD_I18N.ru).sort();
    expect(hy).toEqual(ru);
    for (const key of hy as Array<keyof typeof CLOUD_I18N.hy>) {
      expect(CLOUD_I18N.hy[key].trim().length).toBeGreaterThan(0);
      expect(CLOUD_I18N.ru[key].trim().length).toBeGreaterThan(0);
    }
  });
});

describe("Idram checksum verification", () => {
  it("accepts a valid MD5 checksum and rejects a tampered one", () => {
    const checksum = buildIdramChecksum({
      recAccount: "100000000",
      amount: "4900.00",
      secretKey: "secret",
      billNo: "MP1",
      payerAccount: "200000000",
      transId: "12345678901234",
      transDate: "26/12/2026",
    });
    expect(
      verifyIdramChecksum(
        {
          EDP_REC_ACCOUNT: "100000000",
          EDP_AMOUNT: "4900.00",
          EDP_BILL_NO: "MP1",
          EDP_PAYER_ACCOUNT: "200000000",
          EDP_TRANS_ID: "12345678901234",
          EDP_TRANS_DATE: "26/12/2026",
          EDP_CHECKSUM: checksum.toLowerCase(),
        },
        "secret",
        "100000000"
      )
    ).toBe(true);
    expect(
      verifyIdramChecksum(
        {
          EDP_AMOUNT: "4900.00",
          EDP_BILL_NO: "MP1",
          EDP_PAYER_ACCOUNT: "200000000",
          EDP_TRANS_ID: "12345678901234",
          EDP_TRANS_DATE: "26/12/2026",
          EDP_CHECKSUM: "DEADBEEF",
        },
        "secret",
        "100000000"
      )
    ).toBe(false);
  });
});

describe("RBAC API enforcement helpers", () => {
  it("hides cost without cost_view and blocks cashier stock permission", () => {
    expect(hasPermission("cashier", "stock")).toBe(false);
    const stripped = stripCost("cashier", { sku: "A", costPriceAmd: 100 });
    expect("costPriceAmd" in stripped).toBe(false);
    const kept = stripCost("owner", { sku: "A", costPriceAmd: 100 });
    expect(kept.costPriceAmd).toBe(100);

    const token = signSession({
      userId: "u1",
      organizationId: "o1",
      storeId: "s1",
      role: "cashier",
      name: "Cashier",
      exp: Date.now() + 10000,
    });
    const request = new Request("http://localhost/api/stock", {
      headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` },
    });
    const result = requirePermission(request, "stock");
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(403);
  });
});

describe("Sync idempotency", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("accepts an event once and marks the retry as duplicate", async () => {
    const registered = await registerStore({
      storeName: "Test Shop",
      ownerName: "Owner",
      phone: "099000000",
      email: "sync-owner@shop.am",
      password: "secret1",
      taxRegime: "turnover",
      defaultDep: 1,
      consent: true,
    });
    const event = {
      id: "e1",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      storeId: registered.storeId,
      terminalId: "till-1",
      eventType: "SALE_COMPLETED" as const,
      payload: { totalAmd: 1000 },
      createdAt: new Date().toISOString(),
      status: "pending" as const,
      attempts: 0,
      lastError: null,
    };
    const first = await ingestSyncEvents(registered.storeId, [event]);
    const second = await ingestSyncEvents(registered.storeId, [event]);
    expect(first.acceptedKeys).toEqual([event.idempotencyKey]);
    expect(second.duplicateKeys).toEqual([event.idempotencyKey]);
    expect(second.acceptedKeys).toEqual([]);
  });
});

describe("Official classifiers", () => {
  it("loads 1,228 ԱՏԳ ԱԱ headings", () => {
    expect(atgHeadingCount()).toBe(1228);
  });
});

describe("Subscription grace", () => {
  it("enters a 3-day grace window after trial end", () => {
    const trialEndsAt = new Date(Date.now() - 86400000).toISOString();
    const evaluated = evaluateSubscription({
      id: "s",
      organizationId: "o",
      storeId: "s",
      planId: "start",
      status: "trial",
      seatLimit: 1,
      maxBranches: null,
      maxTerminals: null,
      extraTills: 0,
      paidBranches: null,
      paidTerminals: null,
      paidUntil: null,
      trialEndsAt,
      currentPeriodEnd: trialEndsAt,
      graceEndsAt: null,
      createdAt: trialEndsAt,
    });
    expect(evaluated.status).toBe("grace");
  });
});
