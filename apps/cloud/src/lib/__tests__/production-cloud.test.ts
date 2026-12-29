import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetFileStoreForTestsAsync } from "../file-store";
import { emptyDatabase } from "../types";
import {
  addStaff,
  completeSale,
  createBranch,
  dashboard,
  listReceipts,
  listStoreBranches,
  listStoreTerminals,
  openShift,
  registerStore,
  upsertProduct,
} from "../domain";
import { adminFromRequest, listTariffPlans, upsertTariffPlan, verifySuperAdminPassword } from "../admin";
import { lookupMasterCatalog, searchMasterCatalog } from "../master-catalog";
import { peekLastTestOtp, sendEmailOtp, verifyEmailOtp } from "../otp";
import { assertProductionDatabase } from "../db-mode";
import { hasPermission } from "@marketpro/shared";

async function register(phone: string) {
  return registerStore({
    storeName: "Prod Shop",
    ownerName: "Owner",
    phone,
    email: `${phone}@shop.am`,
    password: "secret1",
    taxRegime: "turnover",
    defaultDep: 1,
    consent: true,
  });
}

describe("Production DATABASE_URL enforcement", () => {
  it("throws when NODE_ENV is production and DATABASE_URL is missing", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevUrl = process.env.DATABASE_URL;
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    expect(() => assertProductionDatabase()).toThrow(/DATABASE_URL/);
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(() => assertProductionDatabase()).not.toThrow();
    vi.stubEnv("NODE_ENV", prevEnv ?? "test");
    if (prevUrl) vi.stubEnv("DATABASE_URL", prevUrl);
    else vi.unstubAllEnvs();
  });
});

describe("Per-till isolation and owner filters", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("keeps shifts, cash drawers, and receipts isolated per terminalId", async () => {
    const registered = await register("099111001");
    const { adminUpdateStore } = await import("../admin");
    await adminUpdateStore(registered.storeId, { planId: "pro", maxBranches: 1, maxTerminals: 3 });
    const branch = (await listStoreBranches(registered.storeId))[0]!;
    const { bindTerminal } = await import("../domain");
    const till1 = await bindTerminal({ storeId: registered.storeId, deviceId: "pc-1", branchId: branch.id });
    const till2 = await bindTerminal({ storeId: registered.storeId, deviceId: "pc-2", branchId: branch.id });
    expect(till1.id).not.toBe(till2.id);

    await openShift(registered.storeId, registered.user.id, 1000, branch.id, till1.id);
    await openShift(registered.storeId, registered.user.id, 5000, branch.id, till2.id);
    const milk = await upsertProduct(registered.storeId, {
      sku: "MILK-400",
      nameHy: "Կաթնաշոռ 400գ",
      nameRu: "Творог 400 г",
      adgCode: "0406",
      dep: 1,
      salePriceAmd: 890,
      stockQty: 24,
      barcodes: ["4850001000016"],
    }, branch.id);
    await completeSale(registered.storeId, registered.user.id, {
      lines: [{ productId: milk.id, qty: 1, discountPct: 0 }],
      cashAmd: 890,
      cardAmd: 0,
      idramAmd: 0,
      branchId: branch.id,
      terminalId: till1.id,
    });

    const till1Receipts = await listReceipts(registered.storeId, branch.id, till1.id);
    const till2Receipts = await listReceipts(registered.storeId, branch.id, till2.id);
    expect(till1Receipts).toHaveLength(1);
    expect(till2Receipts).toHaveLength(0);

    const dash1 = await dashboard(registered.storeId, branch.id, till1.id);
    const dash2 = await dashboard(registered.storeId, branch.id, till2.id);
    const dashAll = await dashboard(registered.storeId, "all", "all");
    expect(dash1.sales).toBe(890);
    expect(dash2.sales).toBe(0);
    expect(dashAll.sales).toBe(890);
    expect(dash1.shift?.terminalId).toBe(till1.id);
    expect(dash2.shift?.terminalId).toBe(till2.id);
    expect((await listStoreTerminals(registered.storeId)).length).toBeGreaterThanOrEqual(2);
  });
});

describe("Super-Admin RBAC, tariffs, catalog, OTP", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
    process.env.SUPER_ADMIN_EMAILS = "admin@marketpro.am";
    process.env.SUPER_ADMIN_PASSWORD = "admin-secret";
  });

  it("rejects shop users and accepts configured super-admin credentials", async () => {
    expect(await verifySuperAdminPassword("owner@shop.am", "admin-secret")).toBe(false);
    expect(await verifySuperAdminPassword("admin@marketpro.am", "wrong")).toBe(false);
    expect(await verifySuperAdminPassword("admin@marketpro.am", "admin-secret")).toBe(true);
    const shopReq = new Request("http://localhost/api/admin/stores");
    expect(await adminFromRequest(shopReq)).toBeNull();
  });

  it("seeds default tariff plans and enforces maxBranches", async () => {
    const plans = await listTariffPlans();
    expect(plans.map((p) => p.code).sort()).toEqual(["network", "pro", "start"]);
    expect(plans.find((p) => p.code === "start")?.maxBranches).toBe(1);
    expect(plans.find((p) => p.code === "pro")?.maxTerminals).toBe(3);
    const registered = await register("099111002");
    await expect(createBranch(registered.storeId, { name: "Second", address: "Yerevan" })).rejects.toMatchObject({
      message: "branch_limit",
    });
    await upsertTariffPlan({
      code: "start",
      nameHy: "Start",
      nameRu: "Старт",
      priceAmd: 3500,
      maxBranches: 2,
      maxTerminals: 2,
    });
    const created = await createBranch(registered.storeId, { name: "Second", address: "Yerevan" });
    expect(created.branch.name).toBe("Second");
  });

  it("autofills a master catalog barcode with a 4-digit ԱՏԳ ԱԱ code", async () => {
    const { MASTER_CATALOG_SEED } = await import("../master-catalog");
    const seed = MASTER_CATALOG_SEED[0]!;
    // у шаблонных товаров нет выдуманных штрихкодов: их находят по названию, штрихкод добавляет магазин
    expect(seed.barcode).toBe("");
    const hits = await searchMasterCatalog(seed.nameHy);
    const item = hits.find((hit) => hit.nameHy === seed.nameHy);
    expect(item?.atgCode).toMatch(/^\d{4}$/);
    expect(item?.nameHy.length).toBeGreaterThan(1);
  });

  it("verifies a 6-digit email OTP and rejects a wrong code", async () => {
    await registerStore({
      storeName: "OTP Shop",
      ownerName: "Owner",
      email: "otp@shop.am",
      password: "secret1",
      taxRegime: "turnover",
      defaultDep: 1,
      consent: true,
    });
    await sendEmailOtp("otp@shop.am", "login");
    const sent = peekLastTestOtp();
    expect(sent?.code).toMatch(/^\d{6}$/);
    await expect(verifyEmailOtp("otp@shop.am", "000000", "login")).rejects.toMatchObject({ message: "otp_invalid" });
    await sendEmailOtp("otp@shop.am", "login");
    const next = peekLastTestOtp();
    await expect(verifyEmailOtp("otp@shop.am", next!.code, "login")).resolves.toBe(true);
  });

  it("lets the owner add warehouse and cashier staff with branch/till binding", async () => {
    const registered = await register("099111003");
    const branch = (await listStoreBranches(registered.storeId))[0]!;
    const till = (await listStoreTerminals(registered.storeId))[0]!;
    const warehouse = await addStaff(registered.organizationId, registered.storeId, {
      name: "Warehouse",
      phone: "099111004",
      email: "warehouse@shop.am",
      password: "secret1",
      role: "warehouse",
      branchId: branch.id,
    });
    const cashier = await addStaff(registered.organizationId, registered.storeId, {
      name: "Cashier",
      phone: "099111005",
      email: "cashier-prod@shop.am",
      password: "secret1",
      role: "cashier",
      branchId: branch.id,
      terminalId: till.id,
    });
    expect(warehouse.role).toBe("warehouse");
    expect(cashier.terminalId).toBe(till.id);
    expect(hasPermission("warehouse", "stock")).toBe(true);
    expect(hasPermission("cashier", "stock")).toBe(false);
  });
});
