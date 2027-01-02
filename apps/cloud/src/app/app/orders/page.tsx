"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatAmdAmount, hasPermission, parseQty, type Role } from "@marketpro/shared";
import { BranchFilter, branchQuery, readStoredBranch, type BranchOption } from "@/components/BranchFilter";
import { ConfirmButton } from "@/components/ConfirmButton";
import { GoodsSearch } from "@/components/GoodsSearch";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { NumberInput } from "@/components/NumberInput";
import type { CabinetProduct } from "@/components/ProductDrawer";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { OrderRow } from "@/lib/customer-orders";
import { formatDay } from "@/lib/format";
import { addDays, dayOf } from "@/lib/period";
import { unitLabel } from "@/lib/units";

type Line = { productId: string; qty: number };
type Form = { id?: string; branchId?: string; name: string; phone: string; dueOn: string; dueTime: string; note: string; lines: Line[] };

/** Заказы покупателей по дням. Деньги берут на кассе: здесь видно, что приготовить и сколько ещё заплатят. */
export default function OrdersPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role | null>(null);
  const [branchId, setBranchId] = useState("all");
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [products, setProducts] = useState<CabinetProduct[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [closed, setClosed] = useState(false);
  const [find, setFind] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const today = dayOf(Date.now());
  const name = (p: { nameHy: string; nameRu: string }) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;

  useEffect(() => {
    setBranchId(readStoredBranch());
    void fetch("/api/auth/me").then((r) => r.json()).then((me: { user: { role: Role } }) => setRole(me.user.role)).catch(() => null);
    void fetch("/api/stock").then((r) => r.json()).then((data: { products: CabinetProduct[]; branches: BranchOption[] }) => { setProducts(data.products); setBranches(data.branches); }).catch(() => null);
  }, []);
  const load = useCallback(async () => {
    const res = await fetch(`/api/orders${branchQuery(branchId)}`).catch(() => null);
    if (res?.ok) setOrders(((await res.json()) as { orders: OrderRow[] }).orders);
    else setError(t("error.network"));
  }, [branchId, t]);
  useEffect(() => void load(), [load]);
  useAutoRefresh(load);

  async function send(body: object): Promise<boolean> {
    const res = await fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
    setError(res?.ok ? "" : (locale === "hy" ? answer?.messageHy : answer?.messageRu) || t(res ? "common.error" : "error.network"));
    await load();
    return Boolean(res?.ok);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !form) return;
    setBusy(true);
    if (await send({ action: "save", ...form, branchId: form.branchId ?? (branchId === "all" ? undefined : branchId) })) setForm(null);
    setBusy(false);
  }
  const edit = (o: OrderRow) => {
    setError("");
    setForm({ id: o.id, branchId: o.branchId, name: o.name, phone: o.phone, dueOn: o.dueOn, dueTime: o.dueTime, note: o.note, lines: o.lines.map(({ productId, qty }) => ({ productId, qty })) });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const start = () => {
    setError("");
    setForm({ name: "", phone: "", dueOn: addDays(today, 1), dueTime: "", note: "", lines: [] });
  };

  const text = find.trim().toLowerCase();
  const digits = text.replace(/\D/g, "");
  const shown = (orders ?? []).filter((o) => (o.status !== "open") === closed && (!text || o.name.toLowerCase().includes(text) || (digits.length >= 3 && o.phone.replace(/\D/g, "").includes(digits))));
  const days = [...new Set(shown.map((o) => o.dueOn))];
  if (closed) days.reverse();
  const dayName = (day: string) => `${day === today ? `${t("prod.today")}, ` : day === addDays(today, 1) ? `${t("prod.tomorrow")}, ` : ""}${formatDay(day, locale)}`;
  /** Что приготовить за день: одинаковые товары вместе. */
  const toMake = (rows: OrderRow[]) => {
    const sums = new Map<string, { title: string; qty: number; unit: string }>();
    for (const line of rows.flatMap((o) => o.lines)) sums.set(line.productId, { title: name(line), unit: line.unit, qty: (sums.get(line.productId)?.qty ?? 0) + line.qty });
    return [...sums.values()].map((row) => `${row.title} ${Number(row.qty.toFixed(3))} ${unitLabel(row.unit, t)}`).join(", ");
  };

  if (role && !hasPermission(role, "stock")) return <p className="error">{t("error.forbidden")}</p>;
  const old = form?.id ? orders?.find((o) => o.id === form.id) : undefined;
  const goods = (id: string) => products.find((p) => p.id === id);
  const lineOf = (line: Line) => old?.lines.find((l) => l.productId === line.productId) ?? (goods(line.productId) ? { ...goods(line.productId)!, unitPriceAmd: goods(line.productId)!.salePriceAmd, discountPct: 0 } : undefined);

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.orders")}</h1>
        <div className="filters">
          <BranchFilter value={branchId} onChange={setBranchId} />
          {form ? null : (
            <button type="button" className="btn btn-primary" onClick={start}>
              <Icon name="plus" size={18} /> {t("co.new")}
            </button>
          )}
        </div>
      </div>
      <p className="hint">{t("co.hint")}</p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {form ? (
        <form className="card recipe-form" onSubmit={(e: any) => void save(e)}>
          <h2>{t(form.id ? "co.edit" : "co.new")}</h2>
          <div className="order-fields">
            <label className="field">{t("co.name")}<input required maxLength={120} value={form.name} onChange={(e: any) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field">{t("co.phone")}<input type="tel" maxLength={30} value={form.phone} onChange={(e: any) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="field">{t("co.day")}<input type="date" required min={form.id ? undefined : today} value={form.dueOn} onChange={(e: any) => setForm({ ...form, dueOn: e.target.value })} /></label>
            <label className="field">{t("co.time")}<input type="time" value={form.dueTime} onChange={(e: any) => setForm({ ...form, dueTime: e.target.value })} /></label>
          </div>
          <label className="field">{t("co.note")}<textarea rows={2} maxLength={500} placeholder={t("co.noteHint")} value={form.note} onChange={(e: any) => setForm({ ...form, note: e.target.value })} /></label>
          <h3>{t("co.goods")}</h3>
          {form.lines.length > 0 ? (
            <table className="table stack plan-table">
              <tbody>
                {form.lines.map((line) => {
                  const item = lineOf(line);
                  return (
                    <tr key={line.productId}>
                      <td><b>{item ? name(item) : ""}</b>{item ? <div className="muted small">{money(item.unitPriceAmd)} / {unitLabel(item.unit, t)}{item.discountPct > 0 ? ` · −${item.discountPct} %` : ""}</div> : null}</td>
                      <td data-label={t("stock.qty")}>
                        <span className="row">
                          <NumberInput value={line.qty} parse={parseQty} label={`${t("stock.qty")}: ${item ? name(item) : ""}`} onCommit={(qty) => setForm({ ...form, lines: form.lines.map((l) => (l === line ? { ...l, qty } : l)) })} /> {item ? unitLabel(item.unit, t) : ""}
                          <button type="button" className="icon-btn" aria-label={`${t("products.delete")}: ${item ? name(item) : ""}`} onClick={() => setForm({ ...form, lines: form.lines.filter((l) => l !== line) })}><Icon name="close" size={18} /></button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
          <GoodsSearch goods={products.filter((p) => !p.isMaterial && !form.lines.some((l) => l.productId === p.id))} label={t("co.find")} onPick={(productId) => setForm({ ...form, lines: [...form.lines, { productId, qty: 1 }] })} />
          <div className="form-foot">
            <button type="submit" className="btn btn-primary" disabled={busy || form.lines.length === 0}>{t(busy ? "common.loading" : "common.save")}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setForm(null)}>{t("products.cancel")}</button>
          </div>
        </form>
      ) : null}
      <div className="plan-bar orders-bar">
        <div className="chips" role="group" aria-label={t("app.orders")}>
          {[false, true].map((value) => (
            <button key={String(value)} type="button" className={closed === value ? "active" : ""} aria-pressed={closed === value} onClick={() => setClosed(value)}>{t(value ? "co.closed" : "co.open")}</button>
          ))}
        </div>
        <label className="search-box"><Icon name="search" /><input autoComplete="off" placeholder={t("co.search")} aria-label={t("co.search")} value={find} onChange={(e: any) => setFind(e.target.value)} /></label>
      </div>
      {!orders && !error ? <p className="muted">{t("common.loading")}</p> : null}
      {orders && shown.length === 0 ? <div className="card empty">{t(text ? "co.none" : closed ? "co.emptyClosed" : "co.empty")}</div> : null}
      {days.map((day) => {
        const rows = shown.filter((o) => o.dueOn === day);
        const late = !closed && day < today;
        return (
          <section key={day} className="order-day">
            <h2>{dayName(day)} {late ? <span className="tag bad">{t("co.late")}</span> : null}</h2>
            {closed || rows.length < 2 ? null : <p className="muted">{t("co.make")} {toMake(rows)}</p>}
            {rows.map((o) => (
              <article key={o.id} className="card order-card">
                <div className="order-head">
                  <div>
                    <h3>{[o.dueTime, o.name].filter(Boolean).join(" · ")}</h3>
                    <p className="muted small">{o.phone ? <a href={`tel:${o.phone.replace(/[^\d+]/g, "")}`}>{o.phone}</a> : null}{branches.length > 1 && o.branch ? `${o.phone ? " · " : ""}${o.branch}` : ""}</p>
                  </div>
                  {o.status === "open" ? (
                    <span className="row">
                      <button type="button" className="icon-btn" aria-label={`${t("co.edit")}: ${o.name}`} title={t("co.edit")} onClick={() => edit(o)}><Icon name="edit" size={18} /></button>
                      <ConfirmButton label={`${t("co.cancel")}: ${o.name}`} sure={t("delivery.cancelSure")} onConfirm={() => void send({ action: "cancel", id: o.id })}><Icon name="trash" size={18} /></ConfirmButton>
                    </span>
                  ) : <span className={o.status === "done" ? "tag ok" : "tag bad"}>{t(o.status === "done" ? "co.done" : "co.canceled")}</span>}
                </div>
                <p>{o.lines.map((line) => `${name(line)} × ${line.qty} ${unitLabel(line.unit, t)}`).join(", ")}</p>
                {o.note ? <p className="order-note">{o.note}</p> : null}
                <p className="order-sums">
                  <span>{t("pos.total")} <b>{money(o.totalAmd)}</b></span>
                  {o.paidAmd > 0 ? <span>{t("co.paid")} <b>{money(o.paidAmd)}</b></span> : null}
                  {o.returnedAmd > 0 ? <span className="muted">{t("co.returned")} {money(o.returnedAmd)}</span> : null}
                  {o.status === "open" ? <span>{t("co.left")} <b>{money(Math.max(0, o.totalAmd - o.paidAmd))}</b></span> : null}
                </p>
              </article>
            ))}
          </section>
        );
      })}
    </div>
  );
}
