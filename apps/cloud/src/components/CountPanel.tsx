"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { attachScanner, formatAmdAmount, hasPermission, parseQty, receiveProduct, receiveScan, roundMoney, roundQty, settleReceive, sumMoney, type ReceiveLine, type Role, type ScanTarget } from "@marketpro/shared";
import type { BranchOption } from "@/components/BranchFilter";
import { CameraButton, CameraScan, isTouch } from "@/components/CameraScan";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { NumberInput } from "@/components/NumberInput";
import type { CabinetProduct } from "@/components/ProductDrawer";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { CountedRow } from "@/lib/domain";
import { formatDateTime } from "@/lib/format";
import type { Delivery } from "@/lib/types";
import { unitLabel } from "@/lib/units";

type CountDoc = Omit<Delivery, "totalAmd" | "surplusAmd" | "shortageAmd"> & { totalAmd: number | null; surplusAmd: number | null; shortageAmd: number | null };

interface Draft {
  batchId: string;
  lines: ReceiveLine[];
  /** Когда товар посчитали последний раз: проданное позже сервер вычтет сам. */
  times: Record<string, number>;
}

const newDraft = (): Draft => ({ batchId: crypto.randomUUID(), lines: [], times: {} });
const draftKey = (branchId: string) => `mp_count_${branchId}`;

function loadDraft(branchId: string): Draft {
  try {
    const saved = JSON.parse(window.localStorage.getItem(draftKey(branchId)) ?? "") as Draft;
    if (saved.batchId && Array.isArray(saved.lines) && saved.times) return saved;
  } catch {
    // черновика нет
  }
  return newDraft();
}

/** Насчитать можно и ноль. */
const parseCount = (text: string) => (/^\s*0+([.,]0*)?\s*$/.test(text) ? 0 : parseQty(text));

/** Инвентаризация: считаем сканером, сверяем с учётом, расхождение записывается одним документом. */
export function CountPanel({ role, branches, branchId, onChanged }: { role: Role; branches: BranchOption[]; branchId: string; onChanged: () => Promise<void> }) {
  const { t, locale } = useLocale();
  const canCost = hasPermission(role, "cost_view");
  const [target, setTarget] = useState("");
  const branch = branches.find((b) => b.id === (target || branchId)) ?? branches[0];
  const place = branch?.id ?? "";
  const [products, setProducts] = useState<CabinetProduct[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [query, setQuery] = useState("");
  const [onlyOff, setOnlyOff] = useState(false);
  const [zeroRest, setZeroRest] = useState(false);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<CountDoc | null>(null);
  const [past, setPast] = useState<CountDoc[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // учёт нужен именно этой точки: в общем списке остатки филиалов сложены
  const load = useCallback(async () => {
    if (!place) return;
    const [stock, counts] = await Promise.all([fetch(`/api/stock?branchId=${encodeURIComponent(place)}`).catch(() => null), fetch(`/api/counts?branchId=${encodeURIComponent(place)}`).catch(() => null)]);
    if (stock?.ok) setProducts(((await stock.json()) as { products: CabinetProduct[] }).products);
    if (counts?.ok) setPast(((await counts.json()) as { counts: CountDoc[] }).counts);
  }, [place]);
  useEffect(() => {
    setProducts(null);
    setDraft(place ? loadDraft(place) : null);
    void load();
  }, [place, load]);
  useAutoRefresh(load);
  useEffect(() => {
    if (!draft || !place) return;
    try {
      window.localStorage.setItem(draftKey(place), JSON.stringify(draft));
    } catch {
      // без черновика подсчёт просто не переживёт закрытие вкладки
    }
  }, [draft, place]);

  const goods = products ?? [];
  const byId = new Map(goods.map((p) => [p.id, p]));
  const lines = draft ? settleReceive(draft.lines, goods) : [];
  const known = lines.filter((line) => line.productId);
  const unknown = lines.filter((line) => !line.productId);
  const name = (p: { nameHy: string; nameRu: string }) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  const rows = known.map((line) => {
    const product = byId.get(line.productId!)!;
    const difference = roundQty(line.qty - product.stockQty);
    return { line, product, difference, sum: product.costPriceAmd == null ? null : roundMoney(difference * product.costPriceAmd) };
  });
  const off = rows.filter((row) => row.difference !== 0);
  const counted = new Set(known.map((line) => line.productId));
  const rest = goods.filter((p) => p.stockQty !== 0 && !counted.has(p.id));
  const zeroed = zeroRest ? rest : [];
  const sums = [...rows.map((row) => row.sum ?? 0), ...zeroed.map((p) => roundMoney(-p.stockQty * (p.costPriceAmd ?? 0)))];
  const surplus = sumMoney(sums.filter((n) => n > 0));
  const shortage = sumMoney(sums.filter((n) => n < 0).map((n) => -n));
  const { visible, left, more } = useMoreRows(onlyOff ? off : rows, String(onlyOff));

  const change = (next: (lines: ReceiveLine[]) => ReceiveLine[], touched?: string | null) => {
    setDone(null);
    setError("");
    setDraft((prev) => {
      if (!prev) return prev;
      const after = next(settleReceive(prev.lines, goods));
      const id = touched ?? after[0]?.productId;
      return { ...prev, lines: after, times: id ? { ...prev.times, [id]: Date.now() } : prev.times };
    });
  };
  const setQty = (productId: string, qty: number) => change((all) => all.map((row) => (row.productId === productId ? { ...row, qty } : row)), productId);
  const remove = (line: ReceiveLine) => change((all) => all.filter((row) => row.productId !== line.productId || row.code !== line.code), line.productId);
  const refocus = () => {
    if (!isTouch()) inputRef.current?.focus();
  };
  const scan = (code: string) => {
    (document.activeElement as HTMLElement | null)?.blur();
    setQuery("");
    change((all) => receiveScan(all, code, goods));
    refocus();
  };
  const latest = useRef({ scan, blocked: true });
  latest.current = { scan, blocked: busy || !products };
  useEffect(() => attachScanner(window as unknown as ScanTarget, (code) => latest.current.scan(code), () => latest.current.blocked), []);

  const needle = query.trim().toLowerCase();
  const matches = needle.length < 2 ? [] : goods.filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(needle)).slice(0, 8);
  const pick = (id: string) => {
    change((all) => receiveProduct(all, id));
    setQuery("");
    refocus();
  };
  const submitQuery = () => {
    const text = query.trim();
    const exact = goods.find((p) => p.barcodes.includes(text) || p.sku.toLowerCase() === text.toLowerCase());
    if (exact) return pick(exact.id);
    if (matches.length === 1) return pick(matches[0]!.id);
    if (matches.length === 0 && /^[\x21-\x7e]{4,}$/.test(text)) scan(text);
  };
  const answer = () => {
    const first = lines[0];
    if (!first) return "";
    const product = first.productId ? byId.get(first.productId) : undefined;
    return product ? `${name(product)} · ${first.qty} ${unitLabel(product.unit, t)}` : `${first.code} · ${t("receive.unknown")}`;
  };

  async function save() {
    if (busy || !draft || known.length === 0) return;
    setBusy(true);
    setError("");
    const now = Date.now();
    try {
      const res = await fetch("/api/counts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ batchId: draft.batchId, branchId: place, zeroRest, lines: known.map((line) => ({ productId: line.productId, qty: line.qty, agoMs: Math.max(0, now - (draft.times[line.productId!] ?? now)) })) }),
      });
      const body = (await res.json().catch(() => ({}))) as { count?: CountDoc; error?: string; messageHy?: string; messageRu?: string };
      if (!res.ok && body.error !== "already_received") {
        setError((locale === "hy" ? body.messageHy : body.messageRu) || t("common.error"));
        return;
      }
      setDraft({ ...newDraft(), lines: unknown });
      setZeroRest(false);
      setOnlyOff(false);
      setDone(body.count ?? null);
      if (!body.count) setError(t("count.already"));
      await Promise.all([load(), onChanged()]);
    } catch {
      setError(t("error.network"));
    } finally {
      setBusy(false);
      refocus();
    }
  }

  const amd = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  const saveButton = busy ? t("common.loading") : t("count.save");
  if (!draft || !products) return <p className="muted">{t("common.loading")}</p>;
  return (
    <section className="receive">
      <p className="muted">{t("count.hint")}</p>
      {camera ? <CameraScan message={answer()} paused={busy} onScan={scan} onClose={() => setCamera(false)} /> : null}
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
            <CameraButton active={camera} onClick={() => setCamera(!camera)} />
          </label>
          {matches.length > 0 ? (
            <div className="scan-matches">
              {matches.map((p) => (
                <button key={p.id} type="button" onClick={() => pick(p.id)}>
                  <b>{name(p)}</b>
                  <span className="muted small">{p.barcodes[0] ?? p.sku}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {branches.length > 1 ? (
          <label className="field">
            {t("count.where")}
            <select value={place} onChange={(e: any) => setTarget(e.target.value)}>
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
      {done ? (
        <div className="banner receive-done">
          <b>{t("count.done").replace("{n}", done.number)}</b>
          {done.shortageAmd !== null ? (
            <span>
              {t("count.shortage")}: {amd(done.shortageAmd)} · {t("count.surplus")}: {amd(done.surplusAmd ?? 0)}
            </span>
          ) : null}
        </div>
      ) : null}
      {unknown.length > 0 ? (
        <div className="banner warn count-unknown">
          <span>
            {t("count.unknown")}: <b>{unknown.map((line) => line.code).join(", ")}</b>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => change((all) => all.filter((line) => line.productId), "")}>
            {t("count.dropUnknown")}
          </button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        done ? null : <div className="card empty">{t("count.empty")}</div>
      ) : (
        <>
          <label className="check">
            <input type="checkbox" checked={onlyOff} onChange={(e: any) => setOnlyOff(e.target.checked)} />
            {t("count.onlyOff")} ({off.length})
          </label>
          <div className="table-wrap">
            <table className="table stack receive-table">
              <thead>
                <tr>
                  <th>{t("products.name")}</th>
                  <th>{t("count.fact")}</th>
                  <th className="num">{t("count.book")}</th>
                  <th className="num">{t("count.difference")}</th>
                  {canCost ? <th className="num">{t("count.differenceSum")}</th> : null}
                  <th aria-label={t("products.delete")} />
                </tr>
              </thead>
              <tbody>
                {visible.map(({ line, product, difference, sum }) => (
                  <tr key={product.id} className={product.id === lines[0]?.productId ? "picked" : ""}>
                    <td>
                      <b>{name(product)}</b>
                      <div className="muted small">{product.barcodes[0] ?? product.sku}</div>
                    </td>
                    <td data-label={t("count.fact")}>
                      <span className="stepper">
                        <button type="button" aria-label="−" disabled={line.qty <= 0} onClick={() => setQty(product.id, Math.max(0, roundQty(line.qty - 1)))}>
                          <Icon name="minus" size={18} />
                        </button>
                        <NumberInput value={line.qty} parse={parseCount} label={t("count.fact")} onCommit={(qty) => setQty(product.id, qty)} />
                        <button type="button" aria-label="+" onClick={() => setQty(product.id, roundQty(line.qty + 1))}>
                          <Icon name="plus" size={18} />
                        </button>
                      </span>
                    </td>
                    <td data-label={t("count.book")} className="num">
                      {product.stockQty} {unitLabel(product.unit, t)}
                    </td>
                    <td data-label={t("count.difference")} className="num">
                      <span className={difference < 0 ? "tag bad" : difference > 0 ? "tag warn" : "tag ok"}>{difference > 0 ? `+${difference}` : difference === 0 ? "0" : `−${-difference}`}</span>
                    </td>
                    {canCost ? (
                      <td data-label={t("count.differenceSum")} className="num">
                        {sum === null ? "—" : amd(sum)}
                      </td>
                    ) : null}
                    <td className="actions">
                      <button type="button" className="icon-btn" aria-label={t("products.delete")} onClick={() => remove(line)}>
                        <Icon name="close" size={18} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MoreButton left={left} onClick={more} />
          {rest.length > 0 ? (
            <details className="card count-rest">
              <summary>
                {t("count.rest")}: <b>{rest.length}</b>
              </summary>
              <label className="check">
                <input type="checkbox" checked={zeroRest} onChange={(e: any) => setZeroRest(e.target.checked)} />
                {t("count.zeroRest")}
              </label>
              <p className="muted small">{t("count.zeroHint")}</p>
              <ul className="list">
                {rest.slice(0, 200).map((p) => (
                  <li key={p.id}>
                    <span>{name(p)}</span>
                    <span className="tag">
                      {p.stockQty} {unitLabel(p.unit, t)}
                    </span>
                  </li>
                ))}
                {rest.length > 200 ? <li className="muted">+{rest.length - 200}</li> : null}
              </ul>
            </details>
          ) : null}
          <div className="receive-bar">
            <span>
              {t("receive.positions")}: <b>{known.length + zeroed.length}</b>
              {canCost ? (
                <>
                  {" "}
                  · {t("count.shortage")}: <b>{amd(shortage)}</b> · {t("count.surplus")}: <b>{amd(surplus)}</b>
                </>
              ) : null}
            </span>
            <ConfirmButton label={t("receive.clear")} onConfirm={() => setDraft(newDraft())}>
              <Icon name="trash" size={18} />
            </ConfirmButton>
            {zeroRest && rest.length > 0 ? (
              <ConfirmButton className="btn btn-primary" disabled={busy} label={saveButton} sure={t("count.zeroSure").replace("{n}", String(rest.length))} onConfirm={() => void save()}>
                {saveButton}
              </ConfirmButton>
            ) : (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
                {saveButton}
              </button>
            )}
          </div>
        </>
      )}
      <CountLog rows={past} />
    </section>
  );
}

/** Прошлые инвентаризации: недостача, излишек и строки каждой. */
function CountLog({ rows }: { rows: CountDoc[] }) {
  const { t, locale } = useLocale();
  const [open, setOpen] = useState<string | null>(null);
  const [lines, setLines] = useState<CountedRow[] | null>(null);
  if (rows.length === 0) return null;
  const amd = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  async function show(id: string) {
    setLines(null);
    if (open === id) return setOpen(null);
    setOpen(id);
    const res = await fetch(`/api/counts/${id}`).catch(() => null);
    setLines(res?.ok ? ((await res.json()) as { rows: CountedRow[] }).rows : []);
  }
  return (
    <>
      <h2>{t("count.log")}</h2>
      {rows.map((row) => (
        <article key={row.id} className="card delivery">
          <button type="button" aria-expanded={open === row.id} onClick={() => void show(row.id)}>
            <span className="grow">
              <b>
                {t("count.title")} № {row.number}
              </b>
              <span className="muted small">
                {formatDateTime(row.createdAt)}
                {row.author ? ` · ${row.author}` : ""} · {t("receive.positions")}: {row.positions}
              </span>
            </span>
            {row.shortageAmd ? <span className="tag bad">−{amd(row.shortageAmd)}</span> : null}
            {row.surplusAmd ? <span className="tag warn">+{amd(row.surplusAmd)}</span> : null}
          </button>
          {open === row.id ? (
            <div className="delivery-lines">
              {lines ? (
                <>
                  <a className="btn btn-ghost btn-sm" href={`/api/counts/${row.id}?format=xlsx&locale=${locale}`} download>
                    <Icon name="reports" size={18} /> {t("rep.excel")}
                  </a>
                  <ul>
                    {lines
                      .filter((line) => line.difference !== 0)
                      .slice(0, 300)
                      .map((line) => (
                        <li key={line.productId}>
                          <span className="grow">{(locale === "hy" ? line.nameHy : line.nameRu) || line.nameHy}</span>
                          <span>
                            {line.beforeQty} → {line.qty} {unitLabel(line.unit, t)}
                          </span>
                          <b className={line.difference < 0 ? "tag bad" : "tag warn"}>{line.difference > 0 ? `+${line.difference}` : `−${-line.difference}`}</b>
                        </li>
                      ))}
                  </ul>
                  {lines.every((line) => line.difference === 0) ? <p className="muted">{t("count.allMatch")}</p> : null}
                </>
              ) : (
                <p className="muted">{t("common.loading")}</p>
              )}
            </div>
          ) : null}
        </article>
      ))}
    </>
  );
}
