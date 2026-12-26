import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { resetFileStoreForTestsAsync } from "../file-store";
import { adminUpdateStore } from "../admin";
import {
  applyStockMove,
  bindTerminal,
  createBranch,
  listProducts,
  listStoreBranches,
  registerStore,
  transferStock,
  unlinkTerminal,
  upsertProduct,
} from "../domain";
import { emptyDatabase } from "../types";
import { LICENSE_ERRORS } from "../license-errors";
import { LEGAL } from "../legal-config";

async function register() {
  return registerStore({
    storeName: "Chain Shop",
    ownerName: "Owner",
    phone: `099${Math.floor(Math.random() * 1_000_000)
      .toString()
      .padStart(6, "0")}`,
    email: `owner-${Math.random().toString(16).slice(2)}@shop.am`,
    password: "secret1",
    taxRegime: "turnover",
    defaultDep: 1,
    consent: true,
  });
}

describe("License seats: 1 active PC per paid seat", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("exposes plan seat limits from the central pricing config", () => {
    expect(LEGAL.plans.start.tills).toBe(1);
    expect(LEGAL.plans.pro.tills).toBe(3);
    expect(LEGAL.plans.network.tills).toBe(10);
    expect(LEGAL.plans.start.branches).toBe(1);
    expect(LEGAL.plans.network.branches).toBe(5);
  });

  it("binds the first PC, blocks a second PC on Start, and allows replace after unlink", async () => {
    const registered = await register();
    const branches = await listStoreBranches(registered.storeId);
    const branchId = branches[0]!.id;

    const first = await bindTerminal({
      storeId: registered.storeId,
      deviceId: "pc-device-aaaa",
      branchId,
    });
    expect(first.deviceId).toBe("pc-device-aaaa");
    expect(first.publicId.startsWith("MP-TM-")).toBe(true);

    await expect(
      bindTerminal({
        storeId: registered.storeId,
        deviceId: "pc-device-bbbb",
        branchId,
      })
    ).rejects.toMatchObject({
      message: "seat_limit",
      messageHy: LICENSE_ERRORS.seat_limit.hy,
      messageRu: LICENSE_ERRORS.seat_limit.ru,
    });

    const again = await bindTerminal({
      storeId: registered.storeId,
      deviceId: "pc-device-aaaa",
      branchId,
    });
    expect(again.deviceId).toBe("pc-device-aaaa");

    await unlinkTerminal(registered.storeId, first.id);
    const replacement = await bindTerminal({
      storeId: registered.storeId,
      deviceId: "pc-device-bbbb",
      branchId,
    });
    expect(replacement.deviceId).toBe("pc-device-bbbb");
  });
});

describe("Multi-branch stock isolation and transfers", () => {
  beforeEach(async () => {
    process.chdir(path.join(__dirname, "../../../../.."));
    await resetFileStoreForTestsAsync(emptyDatabase());
  });

  it("keeps warehouse quantities isolated per address and transfers stock between branches", async () => {
    const registered = await register();
    await adminUpdateStore(registered.storeId, { planId: "network", maxBranches: 5, maxTerminals: 10 });
    const firstBranch = (await listStoreBranches(registered.storeId))[0]!;
    const created = await createBranch(registered.storeId, {
      name: "Աջափնյակ",
      address: "Երևան, Հալաբյան 12",
      phone: "010111111",
      hdmHost: "192.168.2.50",
    });
    expect(created.branch.publicId.startsWith("MP-BR-")).toBe(true);

    await upsertProduct(registered.storeId, {
      sku: "MILK-400",
      nameHy: "Կաթնաշոռ 400գ",
      nameRu: "Творог 400 г",
      adgCode: "0406",
      dep: 1,
      salePriceAmd: 890,
      stockQty: 24,
      barcodes: ["4850001000016"],
    }, firstBranch.id);
    const milkDefault = (await listProducts(registered.storeId, firstBranch.id)).find((p) => p.sku === "MILK-400")!;
    const milkOtherBefore = (await listProducts(registered.storeId, created.branch.id)).find((p) => p.sku === "MILK-400")!;
    expect(milkDefault.stockQty).toBe(24);
    expect(milkOtherBefore.stockQty).toBe(0);

    await applyStockMove(registered.storeId, {
      productId: milkDefault.id,
      type: "receive",
      qty: 10,
      branchId: created.branch.id,
    });
    expect((await listProducts(registered.storeId, created.branch.id)).find((p) => p.sku === "MILK-400")!.stockQty).toBe(10);
    expect((await listProducts(registered.storeId, firstBranch.id)).find((p) => p.sku === "MILK-400")!.stockQty).toBe(24);

    const moved = await transferStock(registered.storeId, {
      productId: milkDefault.id,
      fromBranchId: firstBranch.id,
      toBranchId: created.branch.id,
      qty: 4,
    });
    expect(moved.fromQty).toBe(20);
    expect(moved.toQty).toBe(14);
    expect((await listProducts(registered.storeId, firstBranch.id)).find((p) => p.sku === "MILK-400")!.stockQty).toBe(20);
    expect((await listProducts(registered.storeId, created.branch.id)).find((p) => p.sku === "MILK-400")!.stockQty).toBe(14);
    expect((await listProducts(registered.storeId, "all")).find((p) => p.sku === "MILK-400")!.stockQty).toBe(34);
  });
});
