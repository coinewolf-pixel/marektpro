"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { findCustomers, type CustomerCard } from "@marketpro/shared";
import { isTouch } from "@/components/CameraScan";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";

const SHOWN = 30;

/** Покупатель на кассе: найти по телефону, имени или карте, а если магазин разрешил, выдать новую карту. */
export function CustomerPicker({ customers, newCardPct, issue, onPick, onClose }: {
  customers: CustomerCard[];
  newCardPct: number;
  issue: (input: { name: string; phone: string; code: string }) => Promise<CustomerCard | string>;
  onPick: (card: CustomerCard) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [find, setFind] = useState("");
  const [form, setForm] = useState<{ name: string; phone: string; code: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const found = findCustomers(customers, find).slice(0, SHOWN);
  useEffect(() => {
    if (!isTouch()) input.current?.focus();
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    const answer = await issue(form);
    setBusy(false);
    if (typeof answer === "string") setError(answer);
    else onPick(answer);
  }
  // набранное в поиске не пропадает: цифры это телефон, буквы имя
  const start = () => setForm({ name: /\d{3}/.test(find) ? "" : find.trim(), phone: /^[\d+\s()-]{6,}$/.test(find.trim()) ? find.trim() : "", code: "" });

  return (
    <div className="modal-back codes-back" onClick={onClose}>
      <div className="codes customers" role="dialog" aria-modal="true" aria-label={t("disc.card")} onClick={(e: any) => e.stopPropagation()}>
        <div className="codes-head">
          <h2>{t(form ? "disc.newCard" : "disc.card")}</h2>
          {form ? null : (
            <input
              ref={input}
              value={find}
              autoComplete="off"
              placeholder={t("disc.findCustomer")}
              aria-label={t("disc.findCustomer")}
              onChange={(e: any) => setFind(e.target.value)}
              onKeyDown={(e: any) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                e.stopPropagation();
                if (found.length === 1) onPick(found[0]!);
              }}
            />
          )}
          <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}><Icon name="close" /></button>
        </div>
        {form ? (
          <form className="customer-form" onSubmit={(e: any) => void save(e)}>
            <label className="field">{t("disc.customer")}<input required autoFocus maxLength={120} value={form.name} onChange={(e: any) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field">{t("disc.phone")}<input type="tel" maxLength={30} value={form.phone} onChange={(e: any) => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="field">{t("disc.code")}<input maxLength={60} placeholder={t("disc.codePlaceholder")} value={form.code} onChange={(e: any) => setForm({ ...form, code: e.target.value })} onKeyDown={(e: any) => { if (e.key === "Enter") e.preventDefault(); }} /></label>
            <p className="hint">{t("disc.issueHint").replace("{pct}", String(newCardPct))}</p>
            {error ? <p className="error" role="alert">{error}</p> : null}
            <button type="submit" className="btn btn-primary" disabled={busy}>{t(busy ? "common.loading" : "disc.issue")}</button>
          </form>
        ) : (
          <div className="customer-list">
            {found.map((card) => (
              <button key={card.id} type="button" onClick={() => onPick(card)}>
                <b>{card.name}</b>
                <span>{[card.phone, card.code].filter(Boolean).join(", ")}</span>
                <strong>{card.wholesale ? t("wh.tag") : `${card.pct} %`}</strong>
              </button>
            ))}
            {found.length === 0 ? <p className="muted">{t(find.trim() ? "disc.noCustomer" : "disc.pickHint")}</p> : null}
            {newCardPct > 0 ? <button type="button" className="btn btn-ghost" onClick={start}><Icon name="plus" size={18} /> {t("disc.newCard")}</button> : null}
          </div>
        )}
      </div>
    </div>
  );
}
