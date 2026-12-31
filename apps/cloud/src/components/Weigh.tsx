"use client";

import { useEffect, useRef, useState } from "react";
import { cleanDecimal, formatAmdAmount, measure, parseDecimal } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { unitLabel } from "@/lib/units";

type Field = "qty" | "amount";
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"] as const;
const DECIMALS: Record<Field, number> = { qty: 3, amount: 2 };

/** Весовой товар: кассир вписывает вес или сумму, второе считается само и ничего не округляется. */
export function Weigh({ product, name, onAdd, onClose }: { product: { unit: string; salePriceAmd: number }; name: string; onAdd: (qty: number) => void; onClose: () => void }) {
  const { t } = useLocale();
  const [field, setField] = useState<Field>("qty");
  const [text, setText] = useState("");
  /** Поле только что выбрали: первая клавиша заменяет число, а не дописывает. */
  const fresh = useRef(true);
  const qtyRef = useRef<HTMLInputElement | null>(null);
  const amountRef = useRef<HTMLInputElement | null>(null);
  const refs = { qty: qtyRef, amount: amountRef };
  const price = product.salePriceAmd;
  const unit = unitLabel(product.unit, t);
  const result = measure(field === "qty" ? { qty: text } : { amount: text }, price);
  const shown: Record<Field, string> = {
    qty: field === "qty" ? text : result ? String(result.qty) : "",
    amount: field === "amount" ? text : result ? String(result.amountAmd) : "",
  };
  useEffect(() => qtyRef.current?.focus(), []);

  const pick = (next: Field) => {
    if (next !== field) {
      setText(shown[next]);
      setField(next);
    }
    fresh.current = true;
    refs[next].current?.select();
  };
  const press = (key: string) => {
    const base = fresh.current && key !== "⌫" ? "" : text;
    fresh.current = false;
    setText(key === "⌫" ? base.slice(0, -1) : cleanDecimal(base + key, DECIMALS[field]));
    refs[field].current?.focus();
  };
  const add = () => result && onAdd(result.qty);

  const input = (id: Field, label: string) => (
    <label className={field === id ? "active" : ""}>
      {label}
      <input
        ref={refs[id]}
        value={shown[id]}
        placeholder="0"
        autoComplete="off"
        inputMode="decimal"
        onFocus={() => pick(id)}
        onChange={(e: any) => {
          fresh.current = false;
          setField(id);
          setText(cleanDecimal((e.target as HTMLInputElement).value, DECIMALS[id]));
        }}
        onKeyDown={(e: any) => {
          if (e.key === "Escape") return onClose();
          if (e.key !== "Enter") return;
          e.preventDefault();
          add();
        }}
      />
    </label>
  );

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={name} onClick={onClose}>
      <div className="card weigh" onClick={(e: any) => e.stopPropagation()}>
        <div className="low-head">
          <div>
            <h2>{name}</h2>
            <p className="muted">
              {formatAmdAmount(price)} {t("common.amd")} / {unit}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="weigh-fields">
          {input("qty", `${t(product.unit === "կգ" ? "weigh.weight" : "weigh.qty")}, ${unit}`)}
          {input("amount", `${t("weigh.sum")}, ${t("common.amd")}`)}
        </div>
        <p className="weigh-line" aria-live="polite">
          {result ? (
            <>
              <b>{result.qty}</b> {unit} × {formatAmdAmount(price)} {t("common.amd")} ={" "}
              <b>
                {formatAmdAmount(result.amountAmd)} {t("common.amd")}
              </b>
            </>
          ) : (
            t("weigh.hint")
          )}
        </p>
        <div className="numpad">
          {KEYS.map((key) => (
            <button key={key} type="button" aria-label={key} onPointerDown={(e: any) => e.preventDefault()} onClick={() => press(key)}>
              {key === "⌫" ? <Icon name="backspace" size={24} /> : key}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-pay" disabled={!result} onClick={add}>
          {t("weigh.add")}
        </button>
      </div>
    </div>
  );
}

/** Сумма в строке чека: её можно вписать, тогда меняется вес. */
export function SumField({ value, onCommit }: { value: number; onCommit: (amountAmd: number) => void }) {
  const { t } = useLocale();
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
        aria-label={t("weigh.sum")}
        value={draft ?? formatAmdAmount(value)}
        onChange={(e: any) => setDraft(cleanDecimal((e.target as HTMLInputElement).value, 2))}
        onFocus={(e: any) => {
          setDraft(String(value));
          const target = e.target as HTMLInputElement;
          requestAnimationFrame(() => target.select());
        }}
        onBlur={commit}
        onKeyDown={(e: any) => {
          if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
        }}
      />
      {t("common.amd")}
    </span>
  );
}
