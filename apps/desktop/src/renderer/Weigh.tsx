import { useEffect, useRef, useState } from "react";
import { cleanDecimal, formatAmdAmount, measure, parseDecimal, type Locale } from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import type { ProductRecord } from "../shared/types";
import { onPhone } from "./Camera";
import { dt, unitLabel } from "./i18n";
import { Icon } from "./Icon";

type Field = "qty" | "amount";
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"] as const;
const DECIMALS: Record<Field, number> = { qty: 3, amount: 2 };

/** Весовой товар: кассир вписывает вес или сумму, второе считается само и ничего не округляется. */
export function Weigh({ locale, product, name, note, onScale, onAdd, onScan, onClose }: {
  locale: Locale;
  product: ProductRecord;
  name: string;
  /** Почему вес не пришёл с весов. */
  note?: string;
  /** Весы подключены: можно взвесить ещё раз. */
  onScale?: () => void;
  onAdd: (qty: number) => void;
  onScan: (code: string) => void;
  onClose: () => void;
}) {
  const [field, setField] = useState<Field>("qty");
  const [text, setText] = useState("");
  /** Поле только что выбрали: первая клавиша заменяет число, а не дописывает. */
  const fresh = useRef(true);
  const inputs = { qty: useRef<HTMLInputElement>(null), amount: useRef<HTMLInputElement>(null) };
  const price = product.salePriceAmd;
  const unit = unitLabel(locale, product.unit);
  const result = measure(field === "qty" ? { qty: text } : { amount: text }, price);
  const shown: Record<Field, string> = {
    qty: field === "qty" ? text : result ? String(result.qty) : "",
    amount: field === "amount" ? text : result ? String(result.amountAmd) : "",
  };

  useEffect(() => inputs.qty.current?.focus(), []);
  // в поле веса попал штрихкод: это другой товар, вписанное число остаётся
  const latest = useRef(onScan);
  latest.current = onScan;
  useEffect(() => listenForScans((code) => latest.current(code), () => false), []);

  const pick = (next: Field) => {
    if (next !== field) {
      setText(shown[next]);
      setField(next);
    }
    fresh.current = true;
    inputs[next].current?.select();
  };
  const press = (key: string) => {
    const base = fresh.current && key !== "⌫" ? "" : text;
    fresh.current = false;
    setText(key === "⌫" ? base.slice(0, -1) : cleanDecimal(base + key, DECIMALS[field]));
    inputs[field].current?.focus();
  };
  const add = () => result && onAdd(result.qty);

  const input = (id: Field, label: string) => (
    <label className={field === id ? "active" : ""}>
      {label}
      <input
        ref={inputs[id]}
        value={shown[id]}
        placeholder="0"
        autoComplete="off"
        inputMode={onPhone() ? "none" : "decimal"}
        onFocus={() => pick(id)}
        onChange={(e) => {
          fresh.current = false;
          setField(id);
          setText(cleanDecimal(e.target.value, DECIMALS[id]));
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") return onClose();
          if (e.key !== "Enter") return;
          e.preventDefault();
          e.stopPropagation();
          add();
        }}
      />
    </label>
  );

  return (
    <div className="modal" onClick={onClose}>
      <div className="card weigh" role="dialog" aria-modal="true" aria-label={name} onClick={(e) => e.stopPropagation()}>
        <div className="page-head">
          <div>
            <h2>{name}</h2>
            <p className="muted">{formatAmdAmount(price)} ֏ / {unit}</p>
          </div>
          <button data-back className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={onClose}><Icon name="close" size={18} /></button>
        </div>
        {note ? <p className="low-note" role="status">{note}</p> : null}
        <div className="weigh-fields">
          {input("qty", `${dt(locale, product.unit === "կգ" ? "weigh.weight" : "weigh.qty")}, ${unit}`)}
          {input("amount", `${dt(locale, "weigh.sum")}, ֏`)}
        </div>
        <p className="weigh-line" aria-live="polite">
          {result ? <><b>{result.qty}</b> {unit} × {formatAmdAmount(price)} ֏ = <b>{formatAmdAmount(result.amountAmd)} ֏</b></> : dt(locale, "weigh.hint")}
        </p>
        <div className="numpad">
          {KEYS.map((key) => (
            <button key={key} type="button" aria-label={key} onPointerDown={(e) => e.preventDefault()} onClick={() => press(key)}>{key === "⌫" ? <Icon name="backspace" size={24} /> : key}</button>
          ))}
        </div>
        <div className="row end">
          {onScale ? <button onClick={onScale}><Icon name="scales" size={20} /> {dt(locale, "weigh.again")}</button> : null}
          <button className="primary" disabled={!result} onClick={add}>{dt(locale, "weigh.add")}</button>
        </div>
      </div>
    </div>
  );
}

/** Сумма в строке чека: её можно вписать, тогда меняется вес. */
export function SumField({ value, label, onCommit }: { value: number; label: string; onCommit: (amountAmd: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const next = parseDecimal(draft ?? "");
    if (draft !== null && next > 0 && next !== value) onCommit(next);
    setDraft(null);
  };
  return (
    <span className="cart-sum sum-edit">
      <input
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        value={draft ?? formatAmdAmount(value)}
        onChange={(e) => setDraft(cleanDecimal(e.target.value, 2))}
        onFocus={(e) => {
          setDraft(String(value));
          const target = e.target;
          requestAnimationFrame(() => target.select());
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      ֏
    </span>
  );
}
