import { useState } from "react";
import { discountBanned, emarkTail, formatAmdAmount, isManualDiscount, isMeasured, missingMarks, needsEmark, qtyForAmount, type Locale } from "@marketpro/shared";
import type { CartLine } from "../shared/types";
import { dt, unitLabel } from "./i18n";
import { Icon } from "./Icon";
import { SumField } from "./Weigh";

/** Количество можно набрать: 24 бутылки не нужно прощёлкивать плюсом. В корзину уходит, когда кассир закончил ввод. */
function QtyField({ value, weighed, label, onCommit }: { value: number; weighed: boolean; label: string; onCommit: (qty: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const typed = Number((draft ?? "").replace(",", "."));
    const next = weighed ? typed : Math.round(typed);
    if (draft !== null && next > 0 && next !== value) onCommit(next);
    setDraft(null);
  };
  return (
    <input
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value.replace(weighed ? /[^\d.,]/g : /\D/g, "").slice(0, 7))}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/** Коды маркировки строки: сколько считано и какие. Лишний или отклонённый код убирают здесь. */
function Marks({ locale, line, onRemoveMark }: { locale: Locale; line: CartLine; onRemoveMark: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const marks = line.marks ?? [];
  if (marks.length === 0 && !needsEmark(line)) return null;
  const missing = missingMarks(line);
  return (
    <div className="cart-marks">
      <button type="button" className={`tag ${missing > 0 ? "warn" : "ok"}`} title={dt(locale, "emark.badgeHint")} aria-expanded={open} disabled={marks.length === 0} onClick={() => setOpen(!open)}>
        {dt(locale, "emark.badge")} {marks.length}/{Math.ceil(line.qty)}
      </button>
      {open && marks.map((code) => (
        <span key={code} className="mark-chip">
          …{emarkTail(code)}
          <button type="button" aria-label={`${dt(locale, "emark.remove")} ${emarkTail(code)}`} title={dt(locale, "emark.remove")} onClick={() => onRemoveMark(code)}><Icon name="close" size={14} /></button>
        </span>
      ))}
    </div>
  );
}

export function CartRow({ locale, line, low, auto, maxDiscount, onQty, onDiscount, onRemove, onRemoveMark }: {
  locale: Locale;
  line: CartLine;
  /** «Осталось 2 шт», если товар заканчивается или его на складе меньше, чем в чеке. */
  low?: { text: string; out: boolean } | null;
  /** Название скидки, которую касса поставила сама. */
  auto?: string | null;
  /** Сколько процентов может поставить этот человек. */
  maxDiscount: number;
  onQty: (qty: number) => void;
  onDiscount: (percent: number) => void;
  onRemove: () => void;
  onRemoveMark: (code: string) => void;
}) {
  const weighed = isMeasured(line.unit);
  const step = weighed ? 0.1 : 1;
  // скидку раньше поставил тот, кому можно: поле остаётся, чтобы её убрать, иначе чек не напечатать
  const canDiscount = maxDiscount > 0 || isManualDiscount(line);
  return (
    <div className={canDiscount ? "cart-row" : "cart-row fixed-price"}>
      <div className="cart-name">
        <b>{locale === "hy" ? line.nameHy : line.nameRu}</b>
        <span>{formatAmdAmount(line.unitPriceAmd)} ֏ / {unitLabel(locale, line.unit)}</span>
        {line.wholesaleAmd === undefined ? null : <em className="auto-discount">{dt(locale, "wh.tag")}</em>}
        {auto ? <em className="auto-discount">−{line.discountPct} % {auto}</em> : null}
        {low ? <em className={low.out ? "low out" : "low"}>{low.text}</em> : null}
        <Marks locale={locale} line={line} onRemoveMark={onRemoveMark} />
      </div>
      <div className="stepper">
        <button aria-label="−" onClick={() => onQty(line.qty - step)}><Icon name="minus" size={18} /></button>
        <QtyField value={line.qty} weighed={weighed} label={dt(locale, "cart.qty")} onCommit={onQty} />
        <button aria-label="+" onClick={() => onQty(line.qty + step)}><Icon name="plus" size={18} /></button>
      </div>
      {canDiscount ? <label className="cart-discount">
        <span>{dt(locale, "cart.discount")}</span>
        <input
          type="number"
          min={0}
          max={maxDiscount}
          disabled={discountBanned(line.adgCode)}
          title={discountBanned(line.adgCode) ? dt(locale, "disc.tobacco") : undefined}
          value={isManualDiscount(line) ? line.discountPct : ""}
          placeholder={String(line.discountPct || 0)}
          onChange={(e) => onDiscount(Math.min(maxDiscount, Math.max(0, Number(e.target.value) || 0)))}
        />
      </label> : null}
      {weighed && line.discountPct < 100 && line.unitPriceAmd > 0 ? (
        <SumField value={line.lineTotalAmd} label={dt(locale, "weigh.sum")} onCommit={(amount) => onQty(qtyForAmount(amount, line.unitPriceAmd, line.discountPct))} />
      ) : (
        <strong className="cart-sum">{formatAmdAmount(line.lineTotalAmd)} ֏</strong>
      )}
      <button className="icon-btn" title={dt(locale, "cart.remove")} aria-label={dt(locale, "cart.remove")} onClick={onRemove}>
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}
