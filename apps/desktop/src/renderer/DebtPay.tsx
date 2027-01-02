import { useEffect, useState, type FormEvent } from "react";
import { formatAmdAmount, roundMoney, type CustomerCard, type Locale } from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import { onPhone } from "./Camera";
import { dt } from "./i18n";
import { Icon } from "./Icon";
import { useDeviceAction } from "./useDeviceAction";

/** Покупатель платит долг, целиком или частью: ՀԴՄ печатает чек «Կանխավճար». */
export function DebtPay({ locale, customer, debt, onDone, onUnsure, onClose }: {
  locale: Locale;
  customer: CustomerCard;
  debt: number;
  onDone: (note: string) => Promise<void>;
  onUnsure: () => void;
  onClose: () => void;
}) {
  const [sum, setSum] = useState(String(Math.floor(debt)));
  const [method, setMethod] = useState<"cash" | "card">("cash");
  const { busy, error, run } = useDeviceAction(locale);
  // наличными долг платят целыми драмами, картой можно и с сотыми
  const amountAmd = Number(sum) === Math.floor(debt) && method === "card" ? debt : Number(sum);
  useEffect(() => listenForScans(() => undefined, () => false), []);
  const pay = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      try {
        await window.marketpro.payDebt({ customerId: customer.id, method, amountAmd });
      } catch (err) {
        if (/HDM_UNCONFIRMED/.test(String(err))) onUnsure();
        throw err;
      }
      const money = (n: number) => `${formatAmdAmount(n)} ֏`;
      await onDone(dt(locale, "cr.done").replace("{sum}", money(amountAmd)).replace("{left}", money(roundMoney(debt - amountAmd))));
    });
  };
  return (
    <div className="modal codes-back" onClick={() => !busy && onClose()}>
      <div className="codes customers orders" role="dialog" aria-modal="true" aria-label={dt(locale, "cr.title")} onClick={(e) => e.stopPropagation()}>
        <div className="codes-head">
          <h2>{dt(locale, "cr.title")}</h2>
          <button data-back className="icon-btn" disabled={busy} aria-label={dt(locale, "pay.close")} onClick={onClose}><Icon name="close" /></button>
        </div>
        {error ? <div className="error order-error" role="alert">{error}</div> : null}
        <form className="customer-form" onSubmit={pay}>
          <p className="order-goods"><b>{customer.name}</b>. {dt(locale, "cr.debt")}: <b>{formatAmdAmount(debt)} ֏</b></p>
          <label>{dt(locale, "cr.sum")}, ֏<input inputMode="numeric" autoComplete="off" autoFocus={!onPhone()} value={sum} onChange={(e) => setSum(String(Math.min(Math.floor(debt), Number(e.target.value.replace(/\D/g, "").slice(0, 9)))).replace(/^0$/, ""))} /></label>
          <div className="methods two" role="group">
            {(["cash", "card"] as const).map((id) => (
              <button key={id} type="button" className={method === id ? "active" : ""} aria-pressed={method === id} onClick={() => setMethod(id)}><Icon name={id} size={20} />{dt(locale, id === "cash" ? "pos.cash" : "pos.card")}</button>
            ))}
          </div>
          <p className="hint">{dt(locale, busy ? "co.printing" : "cr.hint")}</p>
          <button className="primary" type="submit" disabled={busy || !(amountAmd > 0)}>{dt(locale, "co.print")}</button>
        </form>
      </div>
    </div>
  );
}
