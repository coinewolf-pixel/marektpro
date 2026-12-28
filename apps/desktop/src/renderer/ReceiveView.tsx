import { useEffect, useRef, useState } from "react";
import { formatAmdAmount, parseQty, receiveProduct, receiveScan, roundQty, settleReceive, type Locale, type ReceiveLine } from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import type { ProductRecord } from "../shared/types";
import { EMPTY_PRODUCT, ProductDrawer, type ProductForm } from "./ProductDrawer";
import { dt } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

/** Незаконченная приёмка переживает закрытие программы: коробку в сто позиций не сканируют заново. */
const DRAFT_KEY = "marketpro.receive";

interface Draft {
  batchId: string;
  lines: ReceiveLine[];
}

function newDraft(): Draft {
  return { batchId: crypto.randomUUID(), lines: [] };
}

function loadDraft(): Draft {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "") as Draft;
    if (saved.batchId && Array.isArray(saved.lines)) return saved;
  } catch {
    // черновика нет
  }
  return newDraft();
}

/** Поле количества: значение применяется по Enter или уходу из поля, а код сканера в него не попадает. */
function QtyInput({ value, label, scanned, onCommit }: { value: number; label: string; scanned: { current: string }; onCommit: (qty: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? String(value)}
      inputMode="decimal"
      aria-label={label}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => {
        const code = scanned.current;
        const text = draft !== null && code && draft.endsWith(code) ? draft.slice(0, -code.length) : (draft ?? "");
        const qty = parseQty(text);
        if (qty !== null) onCommit(qty);
        setDraft(null);
      }}
    />
  );
}

export function ReceiveView({ locale, products, canCost, startWith, onReload, onClose }: {
  locale: Locale;
  products: ProductRecord[];
  canCost: boolean;
  /** Товар, выбранный кнопкой «+» в списке. */
  startWith: string | null;
  onReload: () => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => {
    const saved = loadDraft();
    return startWith ? { ...saved, lines: receiveProduct(saved.lines, startWith) } : saved;
  });
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<ProductForm | null>(null);
  const [clearing, setClearing] = useState(false);
  const [received, setReceived] = useState<Array<{ productId: string; qty: number; unit: string }> | null>(null);
  const { busy, error, run } = useDeviceAction(locale);
  const inputRef = useRef<HTMLInputElement>(null);
  const scannedRef = useRef("");

  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = settleReceive(draft.lines, products);
  const known = lines.filter((line) => line.productId);
  const unknown = lines.length - known.length;
  const totalQty = roundQty(known.reduce((sum, line) => sum + line.qty, 0));
  const name = (p: ProductRecord) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // без черновика приёмка просто не переживёт перезапуск
    }
  }, [draft]);

  const update = (change: (lines: ReceiveLine[]) => ReceiveLine[]) => {
    setReceived(null);
    setDraft((prev) => ({ ...prev, lines: change(settleReceive(prev.lines, products)) }));
  };
  const patch = (target: ReceiveLine, values: Partial<ReceiveLine>) =>
    update((rows) => rows.map((row) => (row.productId === target.productId && row.code === target.code ? { ...row, ...values } : row)));
  const remove = (target: ReceiveLine) => update((rows) => rows.filter((row) => row.productId !== target.productId || row.code !== target.code));

  const scan = (code: string) => {
    // сначала закрываем поле количества, в котором стоял курсор: набранное до скана число сохраняется
    scannedRef.current = code;
    (document.activeElement as HTMLElement | null)?.blur();
    scannedRef.current = "";
    setQuery("");
    update((rows) => receiveScan(rows, code, products));
    inputRef.current?.focus();
  };
  const latest = useRef({ scan, blocked: false });
  latest.current = { scan, blocked: Boolean(form) || busy };
  useEffect(() => listenForScans((code) => latest.current.scan(code), () => latest.current.blocked), []);
  useEffect(() => {
    if (!form) inputRef.current?.focus();
  }, [form]);

  const needle = query.trim().toLowerCase();
  const matches = needle.length < 2 ? [] : products
    .filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(needle))
    .slice(0, 8);

  const submitQuery = () => {
    const text = query.trim();
    if (!text) return;
    const exact = products.find((p) => p.barcodes.includes(text) || p.sku.toLowerCase() === text.toLowerCase());
    if (exact) update((rows) => receiveProduct(rows, exact.id));
    else if (matches.length === 1) update((rows) => receiveProduct(rows, matches[0]!.id));
    else if (matches.length === 0 && /^[\x21-\x7e]{4,}$/.test(text)) update((rows) => receiveScan(rows, text, products));
    else return;
    setQuery("");
  };

  const accept = () =>
    run(async () => {
      await window.marketpro.receiveStock({
        batchId: draft.batchId,
        lines: known.map((line) => ({ productId: line.productId!, qty: line.qty, costPriceAmd: line.costPriceAmd })),
      }).catch((err: unknown) => {
        // приёмка уже прошла, а программа закрылась раньше, чем список очистился
        if (String(err).includes("already_received")) setDraft(newDraft());
        throw err;
      });
      setReceived(known.map((line) => ({ productId: line.productId!, qty: line.qty, unit: byId.get(line.productId!)?.unit ?? "" })));
      setDraft({ ...newDraft(), lines: lines.filter((line) => !line.productId) });
      await onReload();
    });

  // на вес клеится одна этикетка, на штучный товар по одной на каждую штуку
  const perPiece = (received ?? []).map((row) => ({ productId: row.productId, copies: Number.isInteger(row.qty) && row.unit === "հատ" ? row.qty : 1 }));
  const pieceCount = perPiece.reduce((sum, row) => sum + row.copies, 0);

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h2>{dt(locale, "receive.title")}</h2>
          <span className="muted">{dt(locale, "receive.hint")}</span>
        </div>
        <button onClick={onClose}>{dt(locale, "receive.back")}</button>
      </div>

      <div className="scanbox">
        <input
          ref={inputRef}
          value={query}
          placeholder={dt(locale, "receive.placeholder")}
          aria-label={dt(locale, "receive.placeholder")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitQuery();
            if (e.key === "Escape") setQuery("");
          }}
        />
        {needle.length >= 2 && (
          <div className="scan-matches">
            {matches.map((p) => (
              <button key={p.id} onClick={() => { update((rows) => receiveProduct(rows, p.id)); setQuery(""); inputRef.current?.focus(); }}>
                <b>{name(p)}</b><span className="muted">{p.barcodes[0] ?? p.sku} · {p.stockQty} {p.unit}</span>
              </button>
            ))}
            <button onClick={() => setForm({ ...EMPTY_PRODUCT, ...(/^\d{4,}$/.test(needle) ? { barcodes: needle } : { nameHy: query.trim(), nameRu: query.trim() }) })}>
              + {dt(locale, "receive.create")} «{query.trim()}»
            </button>
          </div>
        )}
      </div>

      {received && (
        <div className="success-banner row">
          <span className="grow">{dt(locale, "receive.done")} {received.length}</span>
          <button disabled={busy} onClick={() => void run(() => window.marketpro.printLabels(received.map((row) => ({ productId: row.productId, copies: 1 }))))}>
            {dt(locale, "receive.printTags")} ({received.length})
          </button>
          {pieceCount > received.length && (
            <button disabled={busy} onClick={() => void run(() => window.marketpro.printLabels(perPiece))}>
              {dt(locale, "receive.printAll")} ({pieceCount})
            </button>
          )}
        </div>
      )}
      {error && <div className="error">{error}</div>}

      {lines.length === 0 && !received && <div className="empty">{dt(locale, "receive.empty")}</div>}
      {lines.length > 0 && (
        <table className="data receive">
          <thead>
            <tr>
              <th>{dt(locale, "cart.product")}</th>
              <th className="num">{dt(locale, "receive.now")}</th>
              <th>{dt(locale, "receive.qty")}</th>
              {canCost && <th>{dt(locale, "products.cost")}</th>}
              <th className="num">{dt(locale, "receive.after")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const product = line.productId ? byId.get(line.productId) : undefined;
              return (
                <tr key={line.productId ?? line.code} className={`${product ? "" : "unknown"} ${index === 0 ? "last" : ""}`}>
                  <td className="cart-name">
                    <b>{product ? name(product) : line.isPlu ? `PLU ${line.code}` : line.code}</b>
                    <span>{product ? (product.barcodes[0] ?? product.sku) : dt(locale, "receive.unknown")}</span>
                  </td>
                  <td className="num muted">{product ? `${product.stockQty} ${product.unit}` : "—"}</td>
                  <td>
                    <span className="stepper">
                      <button aria-label="−" onClick={() => (line.qty > 1 ? patch(line, { qty: roundQty(line.qty - 1) }) : remove(line))}>−</button>
                      <QtyInput value={line.qty} label={dt(locale, "receive.qty")} scanned={scannedRef} onCommit={(qty) => patch(line, { qty })} />
                      <button aria-label="+" onClick={() => patch(line, { qty: roundQty(line.qty + 1) })}>+</button>
                    </span>
                  </td>
                  {canCost && (
                    <td>
                      {product && (
                        <span className="cost">
                          <QtyInput
                            value={line.costPriceAmd ?? product.costPriceAmd ?? 0}
                            label={dt(locale, "products.cost")}
                            scanned={scannedRef}
                            onCommit={(cost) => patch(line, { costPriceAmd: Math.round(cost) })}
                          /> ֏
                        </span>
                      )}
                    </td>
                  )}
                  <td className="num">{product ? <b>{roundQty(product.stockQty + line.qty)} {product.unit}</b> : "—"}</td>
                  <td className="actions">
                    {!product && (
                      <button className="accent" onClick={() => setForm({ ...EMPTY_PRODUCT, ...(line.isPlu ? { weightPlu: line.code, unit: "կգ" } : { barcodes: line.code }) })}>
                        {dt(locale, "receive.create")}
                      </button>
                    )}
                    <button className="icon-btn" aria-label={dt(locale, "products.delete")} onClick={() => remove(line)}>×</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {lines.length > 0 && (
        <div className="savebar">
          <span className="grow">
            {dt(locale, "receive.positions")}: <b>{known.length}</b> · {dt(locale, "receive.qty")}: <b>{formatAmdAmount(Math.floor(totalQty))}{totalQty % 1 ? `,${String(totalQty).split(".")[1]}` : ""}</b>
            {unknown > 0 && <span className="tag warn">{dt(locale, "receive.unknownCount")}: {unknown}</span>}
          </span>
          <button
            className={clearing ? "danger" : ""}
            onBlur={() => setClearing(false)}
            onClick={() => {
              if (!clearing) return setClearing(true);
              setClearing(false);
              setDraft(newDraft());
              inputRef.current?.focus();
            }}
          >
            {dt(locale, clearing ? "receive.clearSure" : "receive.clear")}
          </button>
          <button className="accent" disabled={busy || known.length === 0} onClick={() => void accept()}>{dt(locale, "receive.accept")}</button>
        </div>
      )}

      {form && (
        <ProductDrawer
          locale={locale}
          initial={form}
          canCost={canCost}
          onClose={() => setForm(null)}
          onSaved={async (product) => {
            const typed = query.trim();
            await onReload();
            // карточка создана из поиска, а не из строки списка: сразу добавляем её в приёмку
            if (typed) update((rows) => receiveProduct(rows, product.id));
            setQuery("");
            setForm(null);
          }}
        />
      )}
    </div>
  );
}
