"use client";

import { useEffect, useRef, useState } from "react";
import {
  LABEL_SIZES,
  attachScanner,
  hasPermission,
  parseQty,
  receiveProduct,
  receiveScan,
  roundQty,
  settleReceive,
  type ReceiveLine,
  type Role,
  type ScanTarget,
} from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { Icon } from "@/components/Icon";
import { ConfirmButton } from "@/components/ConfirmButton";
import { EMPTY_PRODUCT, ProductDrawer, type CabinetProduct, type ProductForm } from "@/components/ProductDrawer";
import type { BranchOption } from "@/components/BranchFilter";
import { labelSize, printLabels, rememberLabelSize } from "@/lib/print-labels";
import { unitLabel } from "@/lib/units";

const DRAFT_KEY = "mp_receive";

interface Draft {
  batchId: string;
  lines: ReceiveLine[];
}

const newDraft = (lines: ReceiveLine[] = []): Draft => ({ batchId: crypto.randomUUID(), lines });

function loadDraft(): Draft {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "") as Draft;
    if (saved.batchId && Array.isArray(saved.lines)) return saved;
  } catch {
    // черновика нет
  }
  return newDraft();
}

/** Значение применяется по Enter или уходу из поля, а код сканера в него не попадает. */
function QtyInput({ value, label, scanned, onCommit }: { value: number; label: string; scanned: { current: string }; onCommit: (qty: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? String(value)}
      inputMode="decimal"
      aria-label={label}
      onFocus={(e: any) => e.target.select()}
      onChange={(e: any) => setDraft(e.target.value)}
      onKeyDown={(e: any) => {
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

/** Приёмка на склад сканером: скан прибавляет штуку, весовая этикетка прибавляет вес, новый код ждёт карточку. */
export function ReceivePanel({ role, products, branches, branchId, onChanged }: {
  role: Role;
  products: CabinetProduct[];
  branches: BranchOption[];
  /** Филиал из общего фильтра: «all», если выбраны все. */
  branchId: string;
  onChanged: () => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const [draft, setDraft] = useState<Draft>({ batchId: "", lines: [] });
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<ProductForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [received, setReceived] = useState<Array<{ product: CabinetProduct; qty: number }> | null>(null);
  const [size, setSize] = useState<string>(LABEL_SIZES[0]);
  const [target, setTarget] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scannedRef = useRef("");
  const canCost = hasPermission(role, "cost_view");

  const branch = branches.find((b) => b.id === (target || branchId)) ?? branches[0];
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = settleReceive(draft.lines, products);
  const known = lines.filter((line) => line.productId);
  const totalQty = roundQty(known.reduce((sum, line) => sum + line.qty, 0));
  const name = (p: CabinetProduct) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;

  useEffect(() => {
    setDraft(loadDraft());
    setSize(labelSize());
  }, []);
  useEffect(() => {
    if (!draft.batchId) return;
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // без черновика приёмка просто не переживёт закрытие вкладки
    }
  }, [draft]);

  const update = (change: (rows: ReceiveLine[]) => ReceiveLine[]) => {
    setReceived(null);
    setError("");
    setDraft((prev) => ({ ...prev, lines: change(settleReceive(prev.lines, products)) }));
  };
  const same = (a: ReceiveLine, b: ReceiveLine) => a.productId === b.productId && a.code === b.code;
  const patch = (line: ReceiveLine, values: Partial<ReceiveLine>) =>
    update((rows) => rows.map((row) => (same(row, line) ? { ...row, ...values } : row)));
  const remove = (line: ReceiveLine) => update((rows) => rows.filter((row) => !same(row, line)));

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
  useEffect(
    () => attachScanner(window as unknown as ScanTarget, (code) => latest.current.scan(code), () => latest.current.blocked),
    []
  );
  useEffect(() => {
    if (!form) inputRef.current?.focus();
  }, [form]);

  const needle = query.trim().toLowerCase();
  const matches =
    needle.length < 2
      ? []
      : products.filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(needle)).slice(0, 8);

  function pick(productId: string) {
    update((rows) => receiveProduct(rows, productId));
    setQuery("");
    inputRef.current?.focus();
  }

  function submitQuery() {
    const text = query.trim();
    if (!text) return;
    const exact = products.find((p) => p.barcodes.includes(text) || p.sku.toLowerCase() === text.toLowerCase());
    if (exact) return pick(exact.id);
    if (matches.length === 1) return pick(matches[0]!.id);
    if (matches.length > 0 || !/^[\x21-\x7e]{4,}$/.test(text)) return;
    update((rows) => receiveScan(rows, text, products));
    setQuery("");
  }

  async function accept() {
    if (busy || known.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/stock", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "receive",
          batchId: draft.batchId,
          branchId: branch?.id,
          lines: known.map((line) => ({ productId: line.productId, qty: line.qty, costPriceAmd: line.costPriceAmd })),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; messageHy?: string; messageRu?: string };
        if (body.error === "already_received") {
          // прошлый ответ потерялся по дороге: приёмка записана, второй раз не прибавляем
          setDraft(newDraft());
          await onChanged();
        }
        setError(body.error === "already_received" ? t("receive.already") : (locale === "hy" ? body.messageHy : body.messageRu) || t("common.error"));
        return;
      }
      setReceived(known.flatMap((line) => (byId.has(line.productId!) ? [{ product: byId.get(line.productId!)!, qty: line.qty }] : [])));
      setDraft(newDraft(lines.filter((line) => !line.productId)));
      await onChanged();
    } catch {
      setError(t("error.network"));
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  // на вес клеится одна этикетка, на штучный товар по одной на каждую штуку
  const perPiece = (received ?? []).map(({ product, qty }) => ({ product, copies: Number.isInteger(qty) && product.unit === "հատ" ? qty : 1 }));
  const pieces = perPiece.reduce((sum, row) => sum + row.copies, 0);

  return (
    <section className="receive">
      <p className="muted">{t("receive.hint")}</p>
      <div className="receive-top">
        <div className="scanbox">
          <label className="search-box">
            <Icon name="barcode" />
            <input
              ref={inputRef}
              autoComplete="off"
              placeholder={t("receive.placeholder")}
              aria-label={t("receive.placeholder")}
              value={query}
              onChange={(e: any) => setQuery(e.target.value)}
              onKeyDown={(e: any) => {
                if (e.key === "Enter") submitQuery();
                if (e.key === "Escape") setQuery("");
              }}
            />
          </label>
          {needle.length >= 2 ? (
            <div className="scan-matches">
              {matches.map((p) => (
                <button key={p.id} type="button" onClick={() => pick(p.id)}>
                  <b>{name(p)}</b>
                  <span className="muted small">{p.barcodes[0] ?? p.sku}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...EMPTY_PRODUCT,
                    ...(/^\d{4,}$/.test(needle) ? { barcodes: needle } : { nameHy: query.trim(), nameRu: query.trim() }),
                  })
                }
              >
                <b>
                  + {t("receive.create")} «{query.trim()}»
                </b>
              </button>
            </div>
          ) : null}
        </div>
        {branches.length > 1 ? (
          <label className="field">
            {t("receive.branch")}
            <select value={branch?.id ?? ""} onChange={(e: any) => setTarget(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {error ? <p className="error">{error}</p> : null}
      {received ? (
        <div className="banner receive-done">
          <b>
            {t("receive.done")} {received.length}
          </b>
          <select
            aria-label={t("label.size")}
            title={t("label.size")}
            value={size}
            onChange={(e: any) => {
              setSize(e.target.value);
              rememberLabelSize(e.target.value);
            }}
          >
            {LABEL_SIZES.map((s) => (
              <option key={s} value={s}>
                {s.replace("x", " × ")}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => printLabels(received.map(({ product }) => ({ product, copies: 1 })), size)}>
            <Icon name="printer" size={18} /> {t("receive.printTags")} ({received.length})
          </button>
          {pieces > received.length ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => printLabels(perPiece, size)}>
              {t("receive.printAll")} ({pieces})
            </button>
          ) : null}
        </div>
      ) : null}

      {lines.length === 0 && !received ? <div className="card empty">{t("receive.empty")}</div> : null}
      {lines.length > 0 ? (
        <div className="table-wrap">
          <table className="table stack receive-table">
            <thead>
              <tr>
                <th>{t("products.name")}</th>
                <th>{t("stock.qty")}</th>
                {canCost ? <th>{t("products.cost")}</th> : null}
                <th className="num">{t("receive.after")}</th>
                <th aria-label={t("products.delete")} />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = line.productId ? byId.get(line.productId) : undefined;
                return (
                  <tr key={line.productId ?? line.code} className={!product ? "unknown" : index === 0 ? "picked" : ""}>
                    <td>
                      <b>{product ? name(product) : line.isPlu ? `PLU ${line.code}` : line.code}</b>
                      <div className="muted small">{product ? (product.barcodes[0] ?? product.sku) : t("receive.unknown")}</div>
                      {!product ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => setForm({ ...EMPTY_PRODUCT, ...(line.isPlu ? { weightPlu: line.code, unit: "կգ" } : { barcodes: line.code }) })}
                        >
                          {t("receive.create")}
                        </button>
                      ) : null}
                    </td>
                    <td data-label={t("stock.qty")}>
                      <span className="stepper">
                        <button type="button" aria-label="−" onClick={() => (line.qty > 1 ? patch(line, { qty: roundQty(line.qty - 1) }) : remove(line))}>
                          <Icon name="minus" size={18} />
                        </button>
                        <QtyInput value={line.qty} label={t("stock.qty")} scanned={scannedRef} onCommit={(qty) => patch(line, { qty })} />
                        <button type="button" aria-label="+" onClick={() => patch(line, { qty: roundQty(line.qty + 1) })}>
                          <Icon name="plus" size={18} />
                        </button>
                      </span>
                    </td>
                    {canCost ? (
                      <td data-label={t("products.cost")} className="cost">
                        {product ? (
                          <QtyInput
                            value={line.costPriceAmd ?? product.costPriceAmd ?? 0}
                            label={t("products.cost")}
                            scanned={scannedRef}
                            onCommit={(cost) => patch(line, { costPriceAmd: Math.round(cost) })}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                    <td data-label={t("receive.after")} className="num">
                      {product ? (
                        <>
                          <span className="muted">{product.stockQty} → </span>
                          <b>
                            {roundQty(product.stockQty + line.qty)} {unitLabel(product.unit, t)}
                          </b>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="actions">
                      <button type="button" className="icon-btn" aria-label={t("products.delete")} onClick={() => remove(line)}>
                        <Icon name="close" size={18} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {lines.length > 0 ? (
        <div className="receive-bar">
          <span>
            {t("receive.positions")}: <b>{known.length}</b> · {t("stock.qty")}: <b>{totalQty}</b>
          </span>
          {lines.length > known.length ? (
            <span className="tag warn">
              {t("receive.unknownCount")}: {lines.length - known.length}
            </span>
          ) : null}
          <ConfirmButton label={t("receive.clear")} onConfirm={() => setDraft(newDraft())}>
            <Icon name="trash" size={18} />
          </ConfirmButton>
          <button type="button" className="btn btn-primary" disabled={busy || known.length === 0} onClick={() => void accept()}>
            {busy ? t("common.loading") : t("receive.accept")}
          </button>
        </div>
      ) : null}

      {form ? (
        <ProductDrawer
          initial={form}
          canCost={canCost}
          onClose={() => setForm(null)}
          onSaved={async (product) => {
            const typed = query.trim();
            await onChanged();
            // карточка создана из поиска, а не из строки списка: сразу добавляем её в приёмку
            if (typed) update((rows) => receiveProduct(rows, product.id));
            setQuery("");
            setForm(null);
          }}
        />
      ) : null}
    </section>
  );
}
