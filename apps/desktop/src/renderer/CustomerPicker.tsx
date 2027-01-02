import { useEffect, useRef, useState, type FormEvent } from "react";
import { cardByCode, findCustomers, formatAmdAmount, type CustomerCard, type Locale } from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import { onPhone } from "./Camera";
import { dt } from "./i18n";
import { Icon } from "./Icon";
import { useDeviceAction } from "./useDeviceAction";

const SHOWN = 30;

/** Покупатель на кассе: найти по телефону, имени или карте, а если владелец разрешил, выдать новую карту. Работает без интернета. */
export function CustomerPicker({ locale, customers, newCardPct, debts, onPick, onClose }: {
  locale: Locale;
  debts: Record<string, number>;
  customers: CustomerCard[];
  newCardPct: number;
  onPick: (card: CustomerCard) => void;
  onClose: () => void;
}) {
  const [find, setFind] = useState("");
  const [form, setForm] = useState<{ name: string; phone: string; code: string } | null>(null);
  const { busy, error, run } = useDeviceAction(locale);
  const input = useRef<HTMLInputElement>(null);
  // пока ничего не набрали, на виду те, кому отпускают в долг: их немного, и приходят они часто
  const found = (find.trim() ? findCustomers(customers, find) : customers.filter((c) => c.creditLimitAmd || (debts[c.id] ?? 0) > 0)).slice(0, SHOWN);
  useEffect(() => {
    if (!onPhone()) input.current?.focus();
  }, []);

  // карту считывают и при открытом окне: знакомая сразу выбирается, новая встаёт в поле номера
  const onScan = useRef<(code: string) => void>(() => undefined);
  onScan.current = (code) => {
    const card = cardByCode(customers, code);
    if (card) onPick(card);
    else if (form) setForm({ ...form, code });
    else setFind(code);
  };
  useEffect(() => listenForScans((code) => onScan.current(code), () => false), []);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (form) void run(async () => onPick(await window.marketpro.issueCard(form)));
  };
  // набранное в поиске не пропадает: цифры это телефон, буквы имя
  const start = () => setForm({ name: /\d{3}/.test(find) ? "" : find.trim(), phone: /^[\d+\s()-]{6,}$/.test(find.trim()) ? find.trim() : "", code: "" });

  return (
    <div className="modal codes-back" onClick={onClose}>
      <div className="codes customers" role="dialog" aria-modal="true" aria-label={dt(locale, "disc.card")} onClick={(e) => e.stopPropagation()}>
        <div className="codes-head">
          <h2>{dt(locale, form ? "disc.newCard" : "disc.card")}</h2>
          {form ? null : (
            <input
              ref={input}
              value={find}
              autoComplete="off"
              placeholder={dt(locale, "disc.find")}
              aria-label={dt(locale, "disc.find")}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                e.stopPropagation();
                if (found.length === 1) onPick(found[0]!);
              }}
            />
          )}
          <button data-back className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={onClose}><Icon name="close" /></button>
        </div>
        {form ? (
          <form className="customer-form" onSubmit={save}>
            <label>{dt(locale, "disc.name")}<input required autoFocus maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>{dt(locale, "disc.phone")}<input type="tel" maxLength={30} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label>{dt(locale, "disc.code")}<input maxLength={60} placeholder={dt(locale, "disc.codeHint")} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} /></label>
            <p className="hint">{dt(locale, "disc.issueHint").replace("{pct}", String(newCardPct))}</p>
            {error ? <div className="error" role="alert">{error}</div> : null}
            <button className="primary" type="submit" disabled={busy}>{dt(locale, "disc.issue")}</button>
          </form>
        ) : (
          <div className="customer-list">
            {found.map((card) => (
              <button key={card.id} className="customer" onClick={() => onPick(card)}>
                <b>{card.name}</b>
                <span>{[card.phone, card.code, (debts[card.id] ?? 0) > 0 ? `${dt(locale, "cr.debt")}: ${formatAmdAmount(debts[card.id]!)} ֏` : ""].filter(Boolean).join(", ")}</span>
                <strong>{card.wholesale ? dt(locale, "wh.tag") : `${card.pct} %`}</strong>
              </button>
            ))}
            {found.length === 0 ? <p className="hint">{dt(locale, find.trim() ? "disc.none" : "disc.pickHint")}</p> : null}
            {newCardPct > 0 ? <button onClick={start}><Icon name="plus" size={18} /> {dt(locale, "disc.newCard")}</button> : null}
          </div>
        )}
      </div>
    </div>
  );
}
