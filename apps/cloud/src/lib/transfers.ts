import { batchesLeft, roundMoney, roundQty, sumMoney } from "@marketpro/shared";
import { getBranch, stockRow, syncCatalogStockMirror } from "./chain";
import { DomainError } from "./domain-error";
import { pushBatch } from "./expiry";
import { newId, nowIso } from "./ids";
import { mutateDb, readDb } from "./persistence";
import type { DatabaseShape, Delivery, Product } from "./types";

const LINES_MAX = 1000;
const QTY_MAX = 1_000_000;
const SHOWN = 200;

export interface TransferInput {
  /** Ключ перемещения: повтор с тем же ключом товар второй раз не двигает. */
  batchId?: string;
  fromBranchId: string;
  toBranchId: string;
  lines: Array<{ productId: string; qty: number }>;
  note?: string;
  author?: string;
}

const short = (product: Product, left: number) =>
  new DomainError("insufficient_stock", 409, `Մասնաճյուղում բավարար մնացորդ չկա. ${product.nameHy || product.nameRu} (${left})`, `В магазине столько нет: ${product.nameRu || product.nameHy} (есть ${left})`);

/** Двигает товар между точками вместе со сроками годности. */
function moveGoods(db: DatabaseShape, storeId: string, doc: { id: string; from: string; to: string; lines: Array<{ productId: string; qty: number }>; note: string | null }): Array<{ product: Product; qty: number }> {
  const createdAt = nowIso();
  return doc.lines.map(({ productId, qty }, index) => {
    const product = db.products.find((p) => p.id === productId && p.storeId === storeId);
    if (!product) throw new DomainError("not_found", 404);
    const source = stockRow(db, doc.from, product.id);
    const target = stockRow(db, doc.to, product.id);
    if (source.stockQty < qty) throw short(product, roundQty(source.stockQty));
    // первым уезжает товар без срока, потом тот, у которого срок ближе: так же считается и остаток партий
    const dated = batchesLeft(db.productBatches.filter((b) => b.branchId === doc.from && b.productId === product.id && !b.closedAt), source.stockQty);
    let rest = roundQty(qty - Math.max(0, source.stockQty - dated.reduce((sum, b) => sum + b.leftQty, 0)));
    for (const batch of dated) {
      const taken = Math.min(Math.max(0, rest), batch.leftQty);
      rest = roundQty(rest - taken);
      if (taken > 0) pushBatch(db, { storeId, branchId: doc.to, productId: product.id, qty: taken, deliveryId: doc.id, expiresOn: batch.expiresOn });
    }
    source.stockQty = roundQty(source.stockQty - qty);
    target.stockQty = roundQty(target.stockQty + qty);
    product.updatedAt = createdAt;
    syncCatalogStockMirror(db, product);
    const move = { storeId, productId: product.id, qty, costPriceAmd: product.costPriceAmd, note: doc.note, createdAt };
    db.stockMoves.push({ ...move, id: `${doc.id}:${index}:out`, branchId: doc.from, type: "transfer_out", counterpartBranchId: doc.to });
    db.stockMoves.push({ ...move, id: `${doc.id}:${index}:in`, branchId: doc.to, type: "transfer_in", counterpartBranchId: doc.from });
    return { product, qty };
  });
}

/** Перемещение одним документом: либо всё, либо ничего. */
export async function transferGoods(storeId: string, input: TransferInput): Promise<Delivery> {
  const wanted = new Map<string, number>();
  for (const line of Array.isArray(input.lines) ? input.lines : []) {
    const qty = roundQty(Number(line?.qty));
    if (!(qty > 0) || qty > QTY_MAX) throw new DomainError("invalid_move");
    wanted.set(String(line.productId), roundQty((wanted.get(String(line.productId)) ?? 0) + qty));
  }
  if (wanted.size === 0 || wanted.size > LINES_MAX) throw new DomainError("invalid_move");
  const id = /^[\w-]{8,64}$/.test(input.batchId ?? "") ? `${storeId}:${input.batchId}` : newId();
  return mutateDb({ store: storeId, products: { ids: [...wanted.keys()] }, moves: { batches: [id] }, deliveries: { ids: [id], latest: { limit: 1, kind: "transfer" } }, batches: true }, (db) => {
    const from = getBranch(db, storeId, input.fromBranchId);
    const to = getBranch(db, storeId, input.toBranchId);
    if (!from || !to) throw new DomainError("not_found", 404);
    if (from.id === to.id) throw new DomainError("invalid_move");
    if (db.deliveries.some((d) => d.id === id)) throw new DomainError("already_moved", 409, "Այս տեղափոխումն արդեն գրանցված է", "Это перемещение уже записано");
    const number = String((Number(db.deliveries.find((d) => d.kind === "transfer")?.number) || 0) + 1);
    const note = String(input.note ?? "").trim().slice(0, 200) || null;
    const moved = moveGoods(db, storeId, { id, from: from.id, to: to.id, lines: [...wanted].map(([productId, qty]) => ({ productId, qty })), note });
    const document: Delivery = {
      id, storeId, branchId: from.id, toBranchId: to.id, supplier: "", number, invoiceDate: null, totalAmd: sumMoney(moved.map(({ product, qty }) => roundMoney(qty * (product.costPriceAmd ?? 0)))), positions: moved.length,
      kind: "transfer", surplusAmd: 0, shortageAmd: 0, author: String(input.author ?? "").slice(0, 120), originalId: null, otherAmd: 0, inDebt: false, canceledAt: null, createdAt: nowIso(),
    };
    db.deliveries.push(document);
    return document;
  });
}

export interface TransferRow extends Omit<Delivery, "totalAmd"> {
  from: string;
  to: string;
  totalAmd: number | null;
}

export async function listTransfers(storeId: string, branchId?: string | null): Promise<TransferRow[]> {
  const db = await readDb({ store: storeId, deliveries: { latest: { limit: SHOWN, kind: "transfer" } } });
  const names = new Map(db.branches.map((b) => [b.id, b.name]));
  const branch = branchId && branchId !== "all" ? (db.branches.find((b) => b.id === branchId || b.publicId === branchId)?.id ?? "-") : null;
  return db.deliveries
    .filter((d) => d.kind === "transfer" && (!branch || d.branchId === branch || d.toBranchId === branch))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((d) => ({ ...d, from: names.get(d.branchId) ?? "", to: names.get(d.toBranchId ?? "") ?? "" }));
}

export interface TransferLine {
  productId: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  barcode: string;
  qty: number;
  costPriceAmd: number | null;
}

/** Документ со строками и адресами точек: для просмотра и печати накладной. */
export async function getTransfer(storeId: string, id: string) {
  const db = await readDb({ store: storeId, deliveries: { ids: [id] }, moves: { batches: [id] } });
  const doc = db.deliveries.find((d) => d.id === id && d.kind === "transfer");
  if (!doc) throw new DomainError("not_found", 404);
  // отмена записана под тем же номером: строки самого документа без неё
  const moves = db.stockMoves.filter((m) => m.type === "transfer_out" && m.id.startsWith(`${id}:`) && !m.id.startsWith(`${id}:cancel:`));
  const { products } = await readDb({ store: storeId, products: { ids: moves.map((m) => m.productId) } });
  const byId = new Map(products.map((p) => [p.id, p]));
  const place = (branchId?: string | null) => {
    const branch = db.branches.find((b) => b.id === branchId);
    return { name: branch?.name ?? "", address: branch?.address ?? "" };
  };
  const index = (moveId: string) => Number(moveId.slice(id.length + 1).split(":")[0]);
  const store = db.stores.find((s) => s.id === storeId);
  const company = db.organizations.find((o) => o.id === store?.organizationId);
  return {
    transfer: doc,
    store: { name: company?.name || store?.name || "", tin: company?.tin ?? "" },
    from: place(doc.branchId),
    to: place(doc.toBranchId),
    note: moves[0]?.note ?? "",
    lines: moves
      .sort((a, b) => index(a.id) - index(b.id))
      .map((m): TransferLine => {
        const product = byId.get(m.productId);
        return { productId: m.productId, nameHy: product?.nameHy ?? "", nameRu: product?.nameRu ?? "", unit: product?.unit ?? "", barcode: product?.barcodes[0] ?? "", qty: m.qty, costPriceAmd: m.costPriceAmd };
      }),
  };
}

/** Ошибочное перемещение: товар возвращается обратно, документ остаётся в списке с пометкой. */
export async function cancelTransfer(storeId: string, id: string): Promise<Delivery> {
  const { lines } = await getTransfer(storeId, id);
  return mutateDb({ store: storeId, products: { ids: lines.map((l) => l.productId) }, moves: { batches: [id] }, deliveries: { ids: [id] }, batches: true }, (db) => {
    const doc = db.deliveries.find((d) => d.id === id);
    if (!doc?.toBranchId) throw new DomainError("not_found", 404);
    if (doc.canceledAt) return doc;
    // сроки уехали вместе с товаром: обратно они вернутся сами, потому что у отправителя партии не закрывались
    for (const batch of db.productBatches) if (batch.deliveryId === id) batch.closedAt = nowIso();
    const before = db.productBatches.length;
    moveGoods(db, storeId, { id: `${id}:cancel`, from: doc.toBranchId, to: doc.branchId, lines, note: null });
    db.productBatches.splice(before);
    doc.canceledAt = nowIso();
    return doc;
  });
}
