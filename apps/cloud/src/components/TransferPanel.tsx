"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { attachScanner, formatAmdAmount, hasPermission, parseQty, receiveProduct, receiveScan, roundQty, searchGoods, type ReceiveLine, type Role, type ScanTarget } from "@marketpro/shared";
import { CameraButton, CameraScan, isTouch } from "@/components/CameraScan";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { NumberInput } from "@/components/NumberInput";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { BranchOption } from "@/components/BranchFilter";
import type { CabinetProduct } from "@/components/ProductDrawer";
import { formatDateTime } from "@/lib/format";
import { printWaybill, type Waybill } from "@/lib/print-waybill";
import type { TransferRow } from "@/lib/transfers";
import { unitLabel } from "@/lib/units";

const url = (id: string) => `/api/stock/transfer/${encodeURIComponent(id)}`;

/** Перемещение между своими точками: список собирается сканером, уходит одним документом, накладная печатается. */
export function TransferPanel({ role, branches, own, branchId, onChanged }: {
  role: Role;
  branches: BranchOption[];
  /** Точка сотрудника: отправить можно только с неё. */
  own: string | null;
  branchId: string;
  onChanged: () => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const first = own ?? (branchId !== "all" && branches.some((b) => b.id === branchId) ? branchId : (branches[0]?.id ?? ""));
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(branches.find((b) => b.id !== first)?.id ?? "");
  const [products, setProducts] = useState<CabinetProduct[]>([]);
  const [lines, setLines] = useState<ReceiveLine[]>([]);
  const [batchId, setBatchId] = useState("");
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const [camera, setCamera] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean; id?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [past, setPast] = useState<TransferRow[] | null>(null);
  const [open, setOpen] = useState<Waybill | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const canCost = hasPermission(role, "cost_view");
  const byId = new Map(products.map((p) => [p.id, p]));
  const name = (p: { nameHy: string; nameRu: string }) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;

  const loadGoods = useCallback(async () => {
    if (!from) return;
    const res = await fetch(`/api/stock?branchId=${encodeURIComponent(from)}`).catch(() => null);
    if (res?.ok) setProducts(((await res.json()) as { products: CabinetProduct[] }).products);
  }, [from]);
  const loadPast = useCallback(async () => {
    const res = await fetch(`/api/stock/transfer?branchId=${encodeURIComponent(branchId)}`).catch(() => null);
    if (res?.ok) setPast(((await res.json()) as { transfers: TransferRow[] }).transfers);
  }, [branchId]);
  useEffect(() => void loadGoods(), [loadGoods]);
  useEffect(() => void loadPast(), [loadPast]);
  useEffect(() => setBatchId(crypto.randomUUID()), []);
  useAutoRefresh(async () => void (await Promise.all([loadGoods(), loadPast()])));

  const fail = async (res: Response | null) => {
    const body = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
    setMessage({ bad: true, text: (locale === "hy" ? body?.messageHy : body?.messageRu) || t(res ? "common.error" : "error.network") });
  };
  const refocus = () => {
    if (!isTouch()) inputRef.current?.focus();
  };
  const scan = (code: string) => {
    (document.activeElement as HTMLElement | null)?.blur();
    setQuery("");
    setMessage(null);
    const next = receiveScan(lines, code, products);
    // перемещают только свой товар: кода без карточки в списке не бывает
    if (next[0] && !next[0].productId) setMessage({ bad: true, text: `${code}: ${t("receive.unknown")}` });
    else setLines(next);
    refocus();
  };
  const latest = useRef({ scan, blocked: false });
  latest.current = { scan, blocked: busy };
  useEffect(() => attachScanner(window as unknown as ScanTarget, (code) => latest.current.scan(code), () => latest.current.blocked), []);

  const matches = query.trim().length < 2 ? [] : searchGoods(query, products).slice(0, 8);
  const pick = (productId: string) => {
    setLines(receiveProduct(lines, productId));
    setQuery("");
    setMessage(null);
    refocus();
  };
  const patch = (productId: string | null, qty: number) => setLines(lines.map((line) => (line.productId === productId ? { ...line, qty } : line)));
  const left = (line: ReceiveLine) => byId.get(line.productId ?? "")?.stockQty ?? 0;
  const tooMany = lines.some((line) => line.qty > left(line));

  async function send() {
    if (busy || lines.length === 0 || !to || to === from) return;
    setBusy(true);
    const res = await fetch("/api/stock/transfer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ batchId, fromBranchId: from, toBranchId: to, note, lines: lines.map(({ productId, qty }) => ({ productId, qty })) }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return void (await fail(res));
    const { id, number } = (await res.json()) as { id: string; number: string };
    setMessage({ text: `${t("tr.done")} № ${number}`, id });
    setLines([]);
    setNote("");
    setBatchId(crypto.randomUUID());
    await Promise.all([loadGoods(), loadPast(), onChanged()]);
  }

  async function read(id: string): Promise<Waybill | null> {
    const res = await fetch(url(id)).catch(() => null);
    if (res?.ok) return (await res.json()) as Waybill;
    await fail(res);
    return null;
  }
  const print = async (id: string) => {
    const found = open?.transfer.id === id ? open : await read(id);
    if (found) printWaybill(found, locale, t);
  };
  async function cancel(id: string) {
    const res = await fetch(url(id), { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return void (await fail(res));
    setOpen(null);
    setMessage(null);
    await Promise.all([loadGoods(), loadPast(), onChanged()]);
  }

  const place = (title: string, value: string, set: (id: string) => void, disabled = false) => (
    <label className="field">
      {title}
      <select value={value} disabled={disabled} onChange={(e: any) => set(e.target.value)}>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="receive">
      <p className="muted">{t("tr.hint")}</p>
      <div className="invoice-head">
        {place(t("branch.from"), from, (id) => {
          setFrom(id);
          if (id === to) setTo(from);
        }, Boolean(own))}
        {place(t("branch.to"), to, (id) => setTo(id))}
        <label className="field grow">
          {t("stock.note")}
          <input maxLength={200} value={note} onChange={(e: any) => setNote(e.target.value)} />
        </label>
      </div>
      {from === to ? <p className="error">{t("error.sameBranch")}</p> : null}
      {camera ? <CameraScan message={lines[0] ? `${name(byId.get(lines[0].productId ?? "") ?? { nameHy: "", nameRu: "" })} · ${lines[0].qty}` : ""} paused={busy} onScan={scan} onClose={() => setCamera(false)} /> : null}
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
              if (e.key === "Escape") setQuery("");
              if (e.key !== "Enter") return;
              const exact = products.find((p) => p.barcodes.includes(query.trim()));
              if (exact) pick(exact.id);
              else if (matches.length === 1) pick(matches[0]!.id);
            }}
          />
          <CameraButton active={camera} onClick={() => setCamera(!camera)} />
        </label>
        {matches.length > 0 ? (
          <div className="scan-matches">
            {matches.map((p) => (
              <button key={p.id} type="button" onClick={() => pick(p.id)}>
                <b>{name(p)}</b>
                <span className="muted small">
                  {p.barcodes[0] ?? p.sku} · {p.stockQty} {unitLabel(p.unit, t)}
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {message ? (
        <p className={message.bad ? "error" : "banner"} role={message.bad ? "alert" : "status"}>
          {message.text}{" "}
          {message.id ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void print(message.id!)}>
              <Icon name="printer" size={18} /> {t("tr.print")}
            </button>
          ) : null}
        </p>
      ) : null}
      {lines.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table stack receive-table">
              <thead>
                <tr>
                  <th>{t("products.name")}</th>
                  <th className="num">{t("tr.here")}</th>
                  <th>{t("tr.qty")}</th>
                  <th aria-label={t("products.delete")} />
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const product = byId.get(line.productId ?? "");
                  return product ? (
                    <tr key={product.id}>
                      <td>
                        <b>{name(product)}</b>
                        <div className="muted small">{product.barcodes[0] ?? product.sku}</div>
                      </td>
                      <td className="num" data-label={t("tr.here")}>
                        <span className={line.qty > product.stockQty ? "tag bad" : "tag"}>
                          {product.stockQty} {unitLabel(product.unit, t)}
                        </span>
                      </td>
                      <td data-label={t("tr.qty")}>
                        <span className="stepper">
                          <button type="button" aria-label="−" onClick={() => (line.qty > 1 ? patch(product.id, roundQty(line.qty - 1)) : setLines(lines.filter((l) => l !== line)))}>
                            <Icon name="minus" size={18} />
                          </button>
                          <NumberInput value={line.qty} parse={parseQty} label={t("tr.qty")} onCommit={(qty) => patch(product.id, qty)} />
                          <button type="button" aria-label="+" onClick={() => patch(product.id, roundQty(line.qty + 1))}>
                            <Icon name="plus" size={18} />
                          </button>
                        </span>
                      </td>
                      <td className="actions">
                        <button type="button" className="icon-btn" aria-label={t("products.delete")} onClick={() => setLines(lines.filter((l) => l !== line))}>
                          <Icon name="close" size={18} />
                        </button>
                      </td>
                    </tr>
                  ) : null;
                })}
              </tbody>
            </table>
          </div>
          <div className="receive-bar">
            <span>
              {t("receive.positions")}: <b>{lines.length}</b>
            </span>
            {tooMany ? <span className="tag bad">{t("tr.tooMany")}</span> : null}
            <ConfirmButton label={t("receive.clear")} onConfirm={() => setLines([])}>
              <Icon name="trash" size={18} />
            </ConfirmButton>
            <button type="button" className="btn btn-primary" disabled={busy || tooMany || !to || from === to} onClick={() => void send()}>
              {busy ? t("common.loading") : t("stock.transferApply")}
            </button>
          </div>
        </>
      ) : null}

      <h2>{t("tr.past")}</h2>
      {past && past.length === 0 ? <div className="card empty">{t("tr.empty")}</div> : null}
      {(past ?? []).map((row) => (
        <article key={row.id} className={`card delivery ${row.canceledAt ? "canceled" : ""}`}>
          <button type="button" aria-expanded={open?.transfer.id === row.id} onClick={() => void (open?.transfer.id === row.id ? setOpen(null) : read(row.id).then(setOpen))}>
            <span className="grow">
              <b>
                № {row.number} · {row.from} → {row.to}
              </b>
              <span className="muted small">{[formatDateTime(row.createdAt), row.author, `${t("receive.positions")}: ${row.positions}`].filter(Boolean).join(" · ")}</span>
            </span>
            {row.canceledAt ? <span className="tag bad">{t("delivery.canceled")}</span> : null}
            {canCost && row.totalAmd ? <strong>{formatAmdAmount(row.totalAmd)} {t("common.amd")}</strong> : null}
          </button>
          {open?.transfer.id === row.id ? (
            <div className="delivery-lines">
              <ul>
                {open.lines.map((line) => (
                  <li key={line.productId}>
                    <span className="grow">{name(line)}</span>
                    <span>
                      {line.qty} {unitLabel(line.unit, t)}
                    </span>
                  </li>
                ))}
              </ul>
              {open.note ? <p className="muted small">{open.note}</p> : null}
              <div className="delivery-cancel">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void print(row.id)}>
                  <Icon name="printer" size={18} /> {t("tr.print")}
                </button>
                {row.canceledAt || (own && own !== row.branchId) ? null : (
                  <ConfirmButton className="btn btn-ghost btn-sm" sure={t("delivery.cancelSure")} label={t("tr.cancel")} onConfirm={() => void cancel(row.id)}>
                    {t("tr.cancel")}
                  </ConfirmButton>
                )}
              </div>
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}
