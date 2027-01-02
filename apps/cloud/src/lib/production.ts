import { Prisma } from "@prisma/client";
import { roundMoney, roundQty, sumMoney } from "@marketpro/shared";
import { operationalBranchId, overlayProduct, stockRow, syncCatalogStockMirror } from "./chain";
import { orderedFor } from "./customer-orders";
import { prismaEnabled } from "./db-mode";
import { DomainError } from "./domain-error";
import { pushBatch } from "./expiry";
import { newId, nowIso } from "./ids";
import { addDays, dayOf, dayStartIso } from "./period";
import { mutateDb, readDb } from "./persistence";
import { getPrismaClient } from "./prisma-client";
import { recipeCost } from "./recipe-cost";
import type { DatabaseShape, Delivery, Product, Recipe, RecipeLabel, StockMoveType } from "./types";

const LINES_MAX = 60;
const QTY_MAX = 1_000_000;
const SHOWN = 200;
/** «Обычно» это среднее за столько одинаковых дней недели. */
const WEEKS = 4;
const DAY = 86_400_000;
const YEREVAN = 4 * 3_600_000;

const live = (r: Recipe) => r.deletedAt === null;
const wrong = (code: string, hy: string, ru: string) => new DomainError(code, 400, hy, ru);

export interface RecipeRow {
  id: string;
  productId: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  yieldQty: number;
  shelfDays: number | null;
  label: RecipeLabel | null;
  barcode: string;
  tillCode: string;
  lines: Array<{ productId: string; nameHy: string; nameRu: string; unit: string; qty: number; stockQty: number; costPriceAmd: number | null }>;
  /** Себестоимость единицы; null: у какого-то продукта нет закупочной цены. */
  unitCostAmd: number | null;
  salePriceAmd: number;
  stockQty: number;
  /** Сколько продают в такой день недели. null: продаж ещё не было. */
  usualQty: number | null;
  /** Сколько заказали к этому дню. */
  orderedQty: number;
}

/** Сколько каждого товара обычно продают в этот день недели: по четырём последним. */
async function usualSales(storeId: string, branchId: string | null, ids: string[], day: string): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const today = dayOf(Date.now());
  const since = dayStartIso(addDays(today, -7 * WEEKS));
  const until = dayStartIso(today);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  let rows: Array<{ productId: string; qty: number; first: string }>;
  if (prismaEnabled()) {
    rows = await getPrismaClient().$queryRaw<typeof rows>`
      SELECT i."productId", SUM(i."qty")::float8 AS "qty", to_char(MIN(r."createdAt") + interval '4 hours', 'YYYY-MM-DD') AS "first"
      FROM "Receipt" r JOIN "ReceiptItem" i ON i."receiptId" = r."id"
      WHERE r."storeId" = ${storeId} AND r."type"::text = 'sale' AND r."createdAt" >= ${new Date(since)} AND r."createdAt" < ${new Date(until)}
        AND EXTRACT(ISODOW FROM r."createdAt" + interval '4 hours') = ${weekday} AND i."productId" IN (${Prisma.join(ids)})
        ${branchId ? Prisma.sql`AND r."branchId" = ${branchId}` : Prisma.empty}
      GROUP BY i."productId"`;
  } else {
    const { receipts } = await readDb({ store: storeId, sales: { page: { limit: Number.MAX_SAFE_INTEGER } } });
    const found = new Map<string, (typeof rows)[number]>();
    for (const r of receipts) {
      const local = new Date(Date.parse(r.createdAt) + YEREVAN);
      if (r.type !== "sale" || r.createdAt < since || r.createdAt >= until || (branchId && r.branchId !== branchId) || (local.getUTCDay() || 7) !== weekday) continue;
      const sold = local.toISOString().slice(0, 10);
      for (const item of r.items.filter((i) => ids.includes(i.productId))) {
        const row = found.get(item.productId) ?? { productId: item.productId, qty: 0, first: sold };
        found.set(item.productId, { ...row, qty: row.qty + item.qty, first: sold < row.first ? sold : row.first });
      }
    }
    rows = [...found.values()];
  }
  // новый товар продают вторую неделю: делим на два дня, а не на четыре
  return new Map(rows.map((row) => [row.productId, roundQty(row.qty / Math.min(WEEKS, Math.max(1, Math.ceil((Date.parse(today) - Date.parse(row.first)) / (7 * DAY)))))]));
}

/** Рецепты магазина вместе с остатками, себестоимостью и обычными продажами на этот день. */
export async function listRecipes(storeId: string, branchId: string | null, day = dayOf(Date.now())): Promise<RecipeRow[]> {
  const db = await readDb({ store: storeId, recipes: true });
  const branch = branchId && branchId !== "all" ? operationalBranchId(db, storeId, branchId) : null;
  const recipes = db.recipes.filter(live);
  const ids = [...new Set(recipes.flatMap((r) => [r.productId, ...r.lines.map((l) => l.productId)]))];
  const [goods, usual, ordered] = await Promise.all([readDb({ store: storeId, products: { ids } }), usualSales(storeId, branch, recipes.map((r) => r.productId), day), orderedFor(storeId, branch, day)]);
  const cards = new Map(goods.products.map((p) => [p.id, overlayProduct(goods, p, branch ?? "all")]));
  return recipes
    .flatMap((r): RecipeRow[] => {
      const card = cards.get(r.productId);
      if (!card?.isActive) return [];
      return [{
        id: r.id, productId: r.productId, nameHy: card.nameHy, nameRu: card.nameRu, unit: card.unit, yieldQty: r.yieldQty, shelfDays: r.shelfDays, label: r.label, barcode: card.barcodes[0] ?? "", tillCode: card.tillCode ?? "", salePriceAmd: card.salePriceAmd, stockQty: roundQty(card.stockQty),
        usualQty: usual.get(r.productId) ?? null, orderedQty: roundQty(ordered.get(r.productId) ?? 0), unitCostAmd: recipeCost(r, (id) => cards.get(id)?.costPriceAmd ?? null),
        lines: r.lines.map((line) => {
          const item = cards.get(line.productId);
          return { ...line, nameHy: item?.nameHy ?? "", nameRu: item?.nameRu ?? "", unit: item?.unit ?? "", stockQty: roundQty(item?.stockQty ?? 0), costPriceAmd: item?.costPriceAmd ?? null };
        }),
      }];
    })
    .sort((a, b) => a.nameHy.localeCompare(b.nameHy));
}

export interface RecipeInput {
  productId?: string;
  yieldQty?: number;
  lines?: Array<{ productId?: string; qty?: number }>;
  shelfDays?: number | null;
}

const quantity = (value: unknown): number => {
  const qty = typeof value === "number" ? roundQty(value) : NaN;
  if (!(qty > 0) || qty > QTY_MAX) throw wrong("invalid_qty", "Ստուգեք քանակը", "Проверьте количество");
  return qty;
};

/** Один товар, один рецепт: повторное сохранение его меняет. */
export async function saveRecipe(storeId: string, input: RecipeInput): Promise<void> {
  const productId = String(input.productId ?? "");
  const yieldQty = quantity(input.yieldQty);
  const merged = new Map<string, number>();
  for (const line of Array.isArray(input.lines) ? input.lines : []) merged.set(String(line?.productId), roundQty((merged.get(String(line?.productId)) ?? 0) + quantity(line?.qty)));
  if (merged.size === 0 || merged.size > LINES_MAX) throw wrong("empty_recipe", "Ավելացրեք բաղադրիչները", "Добавьте, из чего делаете");
  if (merged.has(productId)) throw wrong("self_recipe", "Ապրանքը չի կարող պատրաստվել ինքն իրենից", "Товар не может состоять из самого себя");
  const shelfDays = input.shelfDays == null ? null : Math.round(Number(input.shelfDays));
  if (shelfDays !== null && !(shelfDays >= 0 && shelfDays <= 3650)) throw wrong("invalid_day", "Ստուգեք պիտանելիության ժամկետը", "Проверьте срок годности");
  await mutateDb({ store: storeId, recipes: true, products: { ids: [productId, ...merged.keys()] } }, (db) => {
    const known = (id: string) => db.products.some((p) => p.id === id && p.storeId === storeId && p.isActive);
    if (!known(productId) || [...merged.keys()].some((id) => !known(id))) throw new DomainError("not_found", 404);
    const fresh = { yieldQty, shelfDays, lines: [...merged].map(([id, qty]) => ({ productId: id, qty })), deletedAt: null, updatedAt: nowIso() };
    const old = db.recipes.find((r) => r.productId === productId);
    if (old) Object.assign(old, fresh);
    else db.recipes.push({ id: newId(), storeId, productId, label: null, ...fresh });
  });
}

const LABEL_MAX = { composition: 1200, netto: 40, note: 800, maker: 240 } as const;

/** Тексты этикетки: вписали один раз, дальше печатаются сами. */
export async function saveLabel(storeId: string, id: string, input: Partial<Record<keyof RecipeLabel, unknown>>): Promise<void> {
  const text = (key: keyof RecipeLabel) => String(input[key] ?? "").trim().slice(0, LABEL_MAX[key]);
  const label: RecipeLabel = { composition: text("composition"), netto: text("netto"), note: text("note"), maker: text("maker") };
  await mutateDb({ store: storeId, recipes: true }, (db) => {
    const recipe = db.recipes.find((r) => r.id === id && live(r));
    if (!recipe) throw new DomainError("not_found", 404);
    Object.assign(recipe, { label, updatedAt: nowIso() });
  });
}

/** Кто и где делает: название фирмы и адрес магазина. Адрес производства может быть другим, его правят на этикетке. */
export async function makerOf(storeId: string, branchId: string | null): Promise<string> {
  const db = await readDb({ store: storeId });
  const store = db.stores.find((s) => s.id === storeId);
  const branch = db.branches.find((b) => b.id === branchId) ?? db.branches[0];
  return [db.organizations.find((o) => o.id === store?.organizationId)?.name || store?.name, branch?.address || store?.address].filter(Boolean).join(", ");
}

export async function deleteRecipe(storeId: string, id: string): Promise<void> {
  await mutateDb({ store: storeId, recipes: true }, (db) => {
    const recipe = db.recipes.find((r) => r.id === id && live(r));
    if (!recipe) throw new DomainError("not_found", 404);
    Object.assign(recipe, { deletedAt: nowIso(), updatedAt: nowIso() });
  });
}

function move(db: DatabaseShape, at: { id: string; storeId: string; branchId: string; createdAt: string }, product: Product, type: StockMoveType, qty: number): void {
  const row = stockRow(db, at.branchId, product.id);
  row.stockQty = roundQty(row.stockQty + (type === "produce_in" ? qty : -qty));
  product.updatedAt = at.createdAt;
  syncCatalogStockMirror(db, product);
  db.stockMoves.push({ id: at.id, storeId: at.storeId, branchId: at.branchId, productId: product.id, type, qty, costPriceAmd: product.costPriceAmd, note: null, counterpartBranchId: null, createdAt: at.createdAt });
}

export interface ProduceInput {
  /** Ключ: повтор с тем же ключом второй раз ничего не делает. */
  batchId?: string;
  branchId?: string | null;
  lines: Array<{ productId: string; qty: number }>;
  author?: string;
}

/**
 * Испекли: готовое приходит на склад, продукты уходят по рецептам, себестоимость считается по их закупочным ценам.
 * Нехватка продуктов не останавливает: хлеб уже испечён, остаток уйдёт в минус и это видно на складе.
 */
export async function produce(storeId: string, input: ProduceInput): Promise<Delivery> {
  const made = new Map<string, number>();
  for (const line of Array.isArray(input.lines) ? input.lines : []) made.set(String(line?.productId), roundQty((made.get(String(line?.productId)) ?? 0) + quantity(line?.qty)));
  if (made.size === 0 || made.size > 500) throw wrong("empty_batch", "Գրեք, թե ինչ եք պատրաստել", "Напишите, что приготовили");
  const id = /^[\w-]{8,64}$/.test(input.batchId ?? "") ? `${storeId}:${input.batchId}` : newId();
  const { recipes } = await readDb({ store: storeId, recipes: true });
  const ids = new Set(made.keys());
  for (const recipe of recipes) if (live(recipe) && made.has(recipe.productId)) for (const line of recipe.lines) ids.add(line.productId);
  return mutateDb({ store: storeId, recipes: true, products: { ids: [...ids] }, moves: { batches: [id] }, deliveries: { ids: [id], latest: { limit: 1, kind: "production" } }, batches: {} }, (db) => {
    const branchId = operationalBranchId(db, storeId, input.branchId);
    if (db.deliveries.some((d) => d.id === id)) throw new DomainError("already_made", 409, "Սա արդեն գրանցված է", "Это уже записано");
    const number = String((Number(db.deliveries.find((d) => d.kind === "production")?.number) || 0) + 1);
    const cards = new Map(db.products.map((p) => [p.id, p]));
    const createdAt = nowIso();
    const used = new Map<string, number>();
    const costs: number[] = [];
    let index = 0;
    for (const [productId, qty] of made) {
      const recipe = db.recipes.find((r) => r.productId === productId && live(r));
      const product = cards.get(productId);
      if (!recipe || !product) throw new DomainError("not_found", 404);
      for (const line of recipe.lines) used.set(line.productId, (used.get(line.productId) ?? 0) + (line.qty * qty) / recipe.yieldQty);
      const cost = recipeCost(recipe, (ref) => cards.get(ref)?.costPriceAmd ?? null);
      if (cost !== null) product.costPriceAmd = cost;
      costs.push(roundMoney(qty * (cost ?? 0)));
      const at = { id: `${id}:${index++}`, storeId, branchId, createdAt };
      move(db, at, product, "produce_in", qty);
      if (recipe.shelfDays !== null) pushBatch(db, { id: at.id, storeId, branchId, productId, qty, deliveryId: id, expiresOn: addDays(dayOf(createdAt), recipe.shelfDays) });
    }
    for (const [productId, qty] of used) {
      const product = cards.get(productId);
      // карточку продукта удалили: списывать не с чего
      if (product && roundQty(qty) > 0) move(db, { id: `${id}:${index++}`, storeId, branchId, createdAt }, product, "produce_out", roundQty(qty));
    }
    const document: Delivery = {
      id, storeId, branchId, supplier: "", number, invoiceDate: null, totalAmd: sumMoney(costs), positions: made.size, kind: "production", surplusAmd: 0, shortageAmd: 0,
      author: String(input.author ?? "").slice(0, 120), originalId: null, otherAmd: 0, inDebt: false, canceledAt: null, createdAt,
    };
    db.deliveries.push(document);
    return document;
  });
}

export interface ProductionRow extends Omit<Delivery, "totalAmd"> {
  branch: string;
  totalAmd: number | null;
}

export async function listProduction(storeId: string, branchId: string | null): Promise<ProductionRow[]> {
  const db = await readDb({ store: storeId });
  const branch = branchId && branchId !== "all" ? operationalBranchId(db, storeId, branchId) : null;
  const names = new Map(db.branches.length > 1 ? db.branches.map((b) => [b.id, b.name]) : []);
  const { deliveries } = await readDb({ store: storeId, deliveries: { latest: { limit: SHOWN, kind: "production", ...(branch ? { branchId: branch } : {}) } } });
  return deliveries.filter((d) => d.kind === "production").sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((d) => ({ ...d, branch: names.get(d.branchId) ?? "" }));
}

export interface ProductionLine {
  productId: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  qty: number;
  costPriceAmd: number | null;
}

/** Что приготовили и что на это ушло. */
export async function getProduction(storeId: string, id: string): Promise<{ document: Delivery; made: ProductionLine[]; used: ProductionLine[] }> {
  const db = await readDb({ store: storeId, deliveries: { ids: [id] }, moves: { batches: [id] } });
  const document = db.deliveries.find((d) => d.id === id && d.kind === "production");
  if (!document) throw new DomainError("not_found", 404);
  const moves = db.stockMoves.filter((m) => !m.id.startsWith(`${id}:cancel:`)).sort((a, b) => Number(a.id.slice(id.length + 1)) - Number(b.id.slice(id.length + 1)));
  const { products } = await readDb({ store: storeId, products: { ids: moves.map((m) => m.productId) } });
  const cards = new Map(products.map((p) => [p.id, p]));
  const rows = (type: StockMoveType) =>
    moves.filter((m) => m.type === type).map((m): ProductionLine => {
      const card = cards.get(m.productId);
      return { productId: m.productId, nameHy: card?.nameHy ?? "", nameRu: card?.nameRu ?? "", unit: card?.unit ?? "", qty: m.qty, costPriceAmd: m.costPriceAmd };
    });
  return { document, made: rows("produce_in"), used: rows("produce_out") };
}

/** Записали по ошибке: готовое уходит со склада, продукты возвращаются. */
export async function cancelProduction(storeId: string, id: string, branchId: string | null): Promise<void> {
  const { document, made, used } = await getProduction(storeId, id);
  if (branchId && branchId !== "all" && document.branchId !== branchId) throw new DomainError("not_found", 404);
  await mutateDb({ store: storeId, products: { ids: [...made, ...used].map((l) => l.productId) }, moves: { batches: [id] }, deliveries: { ids: [id] }, batches: { deliveries: [id] } }, (db) => {
    const doc = db.deliveries.find((d) => d.id === id);
    if (!doc) throw new DomainError("not_found", 404);
    if (doc.canceledAt) return;
    const cards = new Map(db.products.map((p) => [p.id, p]));
    const createdAt = nowIso();
    let index = 0;
    for (const [lines, type] of [[made, "produce_out"], [used, "produce_in"]] as const) {
      for (const line of lines) {
        const product = cards.get(line.productId);
        if (product) move(db, { id: `${id}:cancel:${index++}`, storeId, branchId: doc.branchId, createdAt }, product, type, line.qty);
      }
    }
    for (const batch of db.productBatches) if (batch.deliveryId === id) batch.closedAt = createdAt;
    doc.canceledAt = createdAt;
  });
}

/** Показывать ли раздел: магазин назвал себя пекарней или уже завёл рецепт. */
export async function makesOwnGoods(storeId: string): Promise<boolean> {
  const db = await readDb({ store: storeId, recipes: true });
  return Boolean(db.stores.find((s) => s.id === storeId)?.industries.includes("bakery")) || db.recipes.some(live);
}
