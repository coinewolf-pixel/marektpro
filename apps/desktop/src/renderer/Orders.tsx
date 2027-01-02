import { useEffect, useRef, useState, type FormEvent } from "react";
import { byDue, formatAmdAmount, orderPaid, roundMoney, type CustomerCard, type Locale, type OrderLine, type ShopOrder } from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import type { CartLine } from "../shared/types";
import { onPhone } from "./Camera";
import { dt, unitLabel } from "./i18n";
import { Icon } from "./Icon";
import { useDeviceAction } from "./useDeviceAction";

type Method = "cash" | "card";
type Form = { id?: string; name: string; phone: string; dueOn: string; dueTime: string; note: string; advance: string; method: Method };

/** ГГГГ-ММ-ДД по часам кассы. */
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE");
const shortDay = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
const money = (n: number) => `${formatAmdAmount(n)} ֏`;

/** Заказы на кассе: принять из открытого чека, взять аванс, выдать. Работает без интернета. */
export function Orders({ locale, orders, cart, total, customer, canGive, canReturn, onGive, onPlaced, onChanged, onUnsure, onClose }: {
  locale: Locale;
  orders: ShopOrder[];
  /** Открытый чек: из него делают новый заказ. */
  cart: CartLine[];
  total: number;
  customer: CustomerCard | null;
  /** Есть куда положить товары заказа: чек пуст или свободна другая очередь. */
  canGive: boolean;
  canReturn: boolean;
  onGive: (order: ShopOrder) => void;
  /** Чек стал заказом: корзина больше не нужна. */
  onPlaced: () => Promise<void>;
  onChanged: () => Promise<void>;
  /** ՀԴՄ не ответил, вышел ли чек: вопрос задаёт касса. */
  onUnsure: () => void;
  onClose: () => void;
}) {
  const api = window.marketpro;
  const [find, setFind] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  /** Заказ, за который берут аванс, и сумма. */
  const [paying, setPaying] = useState<{ id: string; sum: string; method: Method } | null>(null);
  /** Действие, которое ждёт второго нажатия. */
  const [sure, setSure] = useState("");
  const [printing, setPrinting] = useState(false);
  const { busy, error, run } = useDeviceAction(locale);
  const input = useRef<HTMLInputElement>(null);
  const text = find.trim().toLowerCase();
  const digits = text.replace(/\D/g, "");
  const open = orders.filter((o) => o.status === "open").sort(byDue);
  const shown = open.filter((o) => !text || o.name.toLowerCase().includes(text) || (digits.length >= 3 && o.phone.replace(/\D/g, "").includes(digits)));
  const today = dayIn(0);
  const canPlace = cart.length > 0 && !cart.some((line) => line.orderId);
  const name = (line: OrderLine) => (locale === "hy" ? line.nameHy : line.nameRu) || line.nameHy;
  const when = (o: ShopOrder) => [o.dueOn === today ? dt(locale, "co.today") : o.dueOn === dayIn(1) ? dt(locale, "co.tomorrow") : shortDay(o.dueOn), o.dueTime].filter(Boolean).join(" ");

  useEffect(() => {
    if (!onPhone()) input.current?.focus();
  }, []);
  // скан при открытом окне в поля не попадает: иначе Enter сканера отправил бы форму
  useEffect(() => listenForScans(() => undefined, () => false), []);

  /** Печать: пока она идёт, окно не закрыть. Без ответа аппарата решает вопрос «вышел ли чек». */
  const print = async (action: () => Promise<unknown>) => {
    setPrinting(true);
    try {
      await action();
    } catch (err) {
      if (/HDM_UNCONFIRMED/.test(String(err))) onUnsure();
      throw err;
    } finally {
      setPrinting(false);
      await onChanged();
    }
  };
  const close = () => !busy && onClose();
  const act = (key: string, action: () => Promise<unknown>) => {
    if (sure !== key) return setSure(key);
    setSure("");
    void run(action);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    void run(async () => {
      const old = form.id ? orders.find((o) => o.id === form.id) : undefined;
      const order = await api.saveOrder({
        id: form.id, name: form.name, phone: form.phone, dueOn: form.dueOn, dueTime: form.dueTime, note: form.note, customerId: old ? old.customerId : (customer?.id ?? null),
        lines: old ? old.lines : cart.map(({ productId, nameHy, nameRu, unit, qty, unitPriceAmd, discountPct, discountBy }) => ({ productId, nameHy, nameRu, unit, qty, unitPriceAmd, discountPct, ...(discountBy ? { discountBy } : {}) })),
      });
      if (!old) await onPlaced();
      setForm(null);
      const amountAmd = Number(form.advance);
      if (!old && amountAmd > 0) await print(() => api.takeAdvance({ orderId: order.id, method: form.method, amountAmd }));
      else await onChanged();
    });
  };
  const advance = (o: ShopOrder) => {
    if (!paying) return;
    const { method, sum } = paying;
    void run(async () => {
      await print(() => api.takeAdvance({ orderId: o.id, method, amountAmd: Number(sum) }));
      setPaying(null);
    });
  };
  const start = () => setForm({ name: customer?.name ?? "", phone: customer?.phone ?? "", dueOn: dayIn(1), dueTime: "", note: "", advance: "", method: "cash" });
  const edit = (o: ShopOrder) => setForm({ id: o.id, name: o.name, phone: o.phone, dueOn: o.dueOn, dueTime: o.dueTime, note: o.note, advance: "", method: "cash" });
  const methods = (value: Method, pick: (method: Method) => void) => (
    <div className="methods two" role="group">
      {(["cash", "card"] as const).map((id) => (
        <button key={id} type="button" className={value === id ? "active" : ""} aria-pressed={value === id} onClick={() => pick(id)}><Icon name={id} size={20} />{dt(locale, id === "cash" ? "pos.cash" : "pos.card")}</button>
      ))}
    </div>
  );
  const sumField = (value: string, max: number, set: (sum: string) => void) => (
    <input inputMode="numeric" autoComplete="off" placeholder="0" aria-label={dt(locale, "co.advance")} value={value} onChange={(e) => set(String(Math.min(max, Number(e.target.value.replace(/\D/g, "").slice(0, 9)))).replace(/^0$/, ""))} />
  );

  return (
    <div className="modal codes-back" onClick={close}>
      <div className="codes customers orders" role="dialog" aria-modal="true" aria-label={dt(locale, "co.title")} onClick={(e) => e.stopPropagation()}>
        <div className="codes-head">
          <h2>{dt(locale, form ? (form.id ? "co.edit" : "co.new") : "co.title")}</h2>
          {form ? null : <input ref={input} value={find} autoComplete="off" placeholder={dt(locale, "co.search")} aria-label={dt(locale, "co.search")} onChange={(e) => setFind(e.target.value)} />}
          <button data-back className="icon-btn" disabled={busy} aria-label={dt(locale, "pay.close")} onClick={() => (form ? setForm(null) : onClose())}><Icon name="close" /></button>
        </div>
        {printing ? <p className="order-printing" role="status"><i className="spinner small" /> {dt(locale, "co.printing")}</p> : null}
        {error && !printing ? <div className="error order-error" role="alert">{error}</div> : null}
        {form ? (
          <form className="customer-form" onSubmit={save}>
            {form.id ? null : <p className="order-goods">{cart.map((l) => `${(locale === "hy" ? l.nameHy : l.nameRu) || l.nameHy} × ${l.qty}`).join(", ")} <b>{money(total)}</b></p>}
            <label>{dt(locale, "co.name")}<input required autoFocus={!onPhone()} maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>{dt(locale, "co.phone")}<input type="tel" maxLength={30} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <div className="order-when">
              <label>{dt(locale, "co.day")}<input type="date" required min={form.id ? undefined : today} value={form.dueOn} onChange={(e) => setForm({ ...form, dueOn: e.target.value })} /></label>
              <label>{dt(locale, "co.time")}<input type="time" value={form.dueTime} onChange={(e) => setForm({ ...form, dueTime: e.target.value })} /></label>
            </div>
            <label>{dt(locale, "co.note")}<textarea rows={2} maxLength={500} placeholder={dt(locale, "co.noteHint")} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
            {form.id ? null : (
              <>
                <label>{dt(locale, "co.advance")}, ֏{sumField(form.advance, total, (advance) => setForm({ ...form, advance }))}</label>
                {form.advance ? methods(form.method, (method) => setForm({ ...form, method })) : null}
                <p className="hint">{dt(locale, "co.advanceHint")}</p>
              </>
            )}
            <button className="primary" type="submit" disabled={busy}>{dt(locale, form.advance ? "co.saveAdvance" : "co.save")}</button>
          </form>
        ) : (
          <div className="customer-list">
            {canPlace ? <button className="accent" disabled={busy} onClick={start}><Icon name="plus" size={18} /> {dt(locale, "co.make")} · {money(total)}</button> : null}
            {shown.map((o) => {
              const paid = orderPaid(o);
              const left = roundMoney(o.totalAmd - paid);
              return (
                <article key={o.id} className="order">
                  <div className="order-top">
                    <b>{when(o)} · {o.name}</b>
                    {o.dueOn < today ? <span className="tag warn">{dt(locale, "co.late")}</span> : null}
                    <strong>{money(o.totalAmd)}</strong>
                  </div>
                  {o.phone ? <p className="muted">{o.phone}</p> : null}
                  <p>{o.lines.map((line) => `${name(line)} × ${line.qty} ${unitLabel(locale, line.unit)}`).join(", ")}</p>
                  {o.note ? <p className="order-note">{o.note}</p> : null}
                  {paid > 0 ? <p>{dt(locale, "co.advance")} <b>{money(paid)}</b> · {dt(locale, "co.left")} <b>{money(Math.max(0, left))}</b></p> : null}
                  {paying?.id === o.id ? (
                    <div className="order-pay">
                      <label>{dt(locale, "co.advance")}, ֏{sumField(paying.sum, left, (sum) => setPaying({ ...paying, sum }))}</label>
                      {methods(paying.method, (method) => setPaying({ ...paying, method }))}
                      <div className="row">
                        <button className="primary" disabled={busy || !(Number(paying.sum) > 0)} onClick={() => advance(o)}>{dt(locale, "co.print")}</button>
                        <button disabled={busy} onClick={() => setPaying(null)}>{dt(locale, "products.cancel")}</button>
                      </div>
                    </div>
                  ) : (
                    <div className="row">
                      <button className="primary" disabled={busy || !canGive} onClick={() => onGive(o)}>{dt(locale, "co.give")}</button>
                      {left > 0 ? <button disabled={busy} onClick={() => setPaying({ id: o.id, sum: "", method: "cash" })}>{dt(locale, "co.take")}</button> : null}
                      <button disabled={busy} onClick={() => edit(o)}>{dt(locale, "co.edit")}</button>
                      {paid > 0 && canReturn ? <button disabled={busy} onClick={() => act(`back:${o.id}`, () => print(() => api.returnAdvance(o.id)))}>{dt(locale, sure === `back:${o.id}` ? "co.sure" : "co.back")}</button> : null}
                      {paid === 0 ? <button disabled={busy} onClick={() => act(`cancel:${o.id}`, () => api.cancelOrder(o.id).then(onChanged))}>{dt(locale, sure === `cancel:${o.id}` ? "co.sure" : "co.cancel")}</button> : null}
                    </div>
                  )}
                </article>
              );
            })}
            {!canGive && open.length > 0 ? <p className="hint">{dt(locale, "co.cartBusy")}</p> : null}
            {shown.length === 0 ? <p className="hint">{dt(locale, text ? "co.none" : "co.empty")}</p> : null}
          </div>
        )}
      </div>
    </div>
  );
}
