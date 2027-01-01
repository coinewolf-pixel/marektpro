import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/products/fill/route";
import { remember } from "../barcode-journal";
import { addStaff, listProducts, registerStore, upsertProduct } from "../domain";
import { resetFileStoreForTestsAsync } from "../file-store";
import { lookupBarcode } from "../master-catalog";
import { applyFills, fillFor, productFills } from "../product-fill";
import { signSession } from "../session";
import { emptyDatabase } from "../types";

const CAMEL = "48517867";
const CREAM = "4751042820250";
const OWN = "4850013000094";
const camel = { barcode: CAMEL, name: "Сигареты Camel Original Legend", nameHy: "Ծխախոտ Camel Original Legend", brand: "Camel", category: "", atgCode: "", source: "buy_am" as const };
const cream = { barcode: CREAM, name: "Крем для тела Чайная роза 190 мл", brand: "", category: "", atgCode: "", source: "kazakhstan_catalog" as const };

const card = (over: object) => ({ id: "1", nameHy: "Ծխախոտ", nameRu: "Сигарет", brand: "", barcodes: [CAMEL], updatedAt: "1", ...over });
const shop = async () => {
  const { user, organizationId, storeId } = await registerStore({ storeName: "Շուկա", ownerName: "Անի", email: "fill@example.com", password: "password-1", taxRegime: "turnover", defaultDep: 1, consent: true });
  return { id: storeId, userId: user.id, organizationId };
};
type Shop = Awaited<ReturnType<typeof shop>>;
const ask = (role: "owner" | "cashier", store: Shop, method: "GET" | "POST", body?: unknown) => {
  const request = new Request("http://localhost/api/products/fill", {
    method,
    headers: { cookie: `mp_session=${signSession({ userId: store.userId, organizationId: store.organizationId, storeId: store.id, role, name: "Անի", branchId: null, terminalId: null, exp: Date.now() + 60_000 })}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return method === "GET" ? GET(request) : POST(request);
};

beforeEach(async () => {
  process.chdir(path.join(__dirname, "../../../../.."));
  vi.stubEnv("STORAGE_DIR", mkdtempSync(path.join(os.tmpdir(), "mp-fill-")));
  vi.stubEnv("OPEN_CATALOG_FILE", path.join(os.tmpdir(), "no-such-base.db"));
  vi.stubEnv("BARCODE_ONLINE", "off");
  await resetFileStoreForTestsAsync(emptyDatabase());
});
afterEach(() => vi.unstubAllEnvs());

describe("дополнить карточки", () => {
  it("дополняет пустое и общее, а осмысленное название владельца не меняет", () => {
    const known = { nameHy: camel.nameHy, nameRu: camel.name, brand: "Camel" };
    expect(fillFor(card({}), known)).toEqual({ id: "1", nameHy: camel.nameHy, nameRu: camel.name, brand: "Camel" });
    expect(fillFor(card({ nameHy: "Կապույտ Քեմել փափուկ", nameRu: "Синий Кэмел мягкий" }), known)).toEqual({ id: "1", brand: "Camel" });
    expect(fillFor(card({ nameHy: "Կապույտ Քեմել փափուկ", nameRu: "Синий Кэмел мягкий", brand: "Camel" }), known)).toBeNull();
    // общее слово на общее слово не меняем
    expect(fillFor(card({}), { nameHy: "Սիգարետ", nameRu: "Сигареты" })).toBeNull();
  });

  it("показывает, что нашлось, меняет только выбранное и не трогает цену, остаток и код", async () => {
    const store = await shop();
    const base = { dep: 2, salePriceAmd: 700, stockQty: 5 };
    vi.stubEnv("BARCODE_ONLINE", "on");
    remember(CAMEL, camel);
    remember(CREAM, cream);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    await upsertProduct(store.id, { ...base, sku: "1", nameHy: "Ծխախոտ", nameRu: "Сигарет", adgCode: "2402", barcodes: [CAMEL] });
    await upsertProduct(store.id, { ...base, sku: "2", nameHy: cream.name, nameRu: cream.name, adgCode: "3304", barcodes: [CREAM] });
    await upsertProduct(store.id, { ...base, sku: "3", nameHy: "Ջուր Ջերմուկ 1 լ", nameRu: "Вода Джермук 1 л", adgCode: "2201", barcodes: [OWN], brand: "Ջերմուկ" });

    const fills = ((await (await ask("owner", store, "GET")).json()) as { items: Array<{ id: string; nameHy?: string }> }).items;
    expect(fills.map((fill) => fill.nameHy).sort()).toEqual(["Ծխախոտ Camel Original Legend", "Մարմնի կրեմ վարդ 190 մլ"].sort());
    const seller = { ...store, userId: (await addStaff(store.organizationId, store.id, { name: "Կարեն", email: "seller@example.com", password: "secret1", role: "cashier" })).id };
    expect((await ask("cashier", seller, "GET")).status).toBe(403);
    expect((await ask("cashier", seller, "POST", { ids: fills.map((f) => f.id) })).status).toBe(403);

    const chosen = fills.find((fill) => fill.nameHy?.includes("Camel"))!;
    expect(await (await ask("owner", store, "POST", { ids: [chosen.id, "чужой"] })).json()).toMatchObject({ filled: 1 });
    const goods = await listProducts(store.id);
    expect(goods.find((p) => p.sku === "1")).toMatchObject({ nameHy: camel.nameHy, nameRu: camel.name, brand: "Camel", adgCode: "2402", dep: 2, salePriceAmd: 700, stockQty: 5, barcodes: [CAMEL] });
    expect(goods.find((p) => p.sku === "2")!.nameHy).toBe(cream.name);
    expect((await productFills(store.id)).map((fill) => fill.id)).toEqual(fills.filter((fill) => fill !== chosen).map((fill) => fill.id));
  });

  it("каталог не ответил: карточку спросят в следующий раз, а не забудут", async () => {
    const store = await shop();
    await upsertProduct(store.id, { sku: "1", nameHy: "Ծխախոտ", nameRu: "Сигарет", adgCode: "2402", dep: 1, barcodes: [CAMEL] });
    const broken = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await productFills(store.id, broken)).toEqual([]);
    const works = vi.fn(async () => ({ nameHy: camel.nameHy, nameRu: camel.name, brand: "Camel" }) as unknown as Awaited<ReturnType<typeof lookupBarcode>>);
    expect(await productFills(store.id, works)).toHaveLength(1);
    await productFills(store.id, works);
    expect(works).toHaveBeenCalledTimes(1);
    expect(await applyFills(store.id, [], works)).toBe(0);
  });
});
