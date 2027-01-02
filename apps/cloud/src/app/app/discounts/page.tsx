"use client";

import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { findCustomers, formatAmdAmount, newCustomerCode, type DiscountRule } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { DebtHistory } from "@/components/DebtHistory";
import { DiscountRuleForm, type RuleProduct } from "@/components/DiscountRuleForm";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { targetText, whenText } from "@/lib/discount-text";
import type { CustomerRow, DiscountsPage, RuleRow } from "@/lib/discounts";
import { formatDate } from "@/lib/format";

type Send = (body: object) => Promise<string>;
const LIMITS = [0, 3, 5, 10, 15, 20, 30, 50, 100];

export default function DiscountsView() {
  const { t, locale } = useLocale();
  const [tab, setTab] = useState<"rules" | "cards">("rules");
  const [data, setData] = useState<DiscountsPage | null>(null);
  const [products, setProducts] = useState<RuleProduct[]>([]);
  const [rule, setRule] = useState<RuleRow | "new" | null>(null);
  const [person, setPerson] = useState<CustomerRow | "new" | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/discounts").catch(() => null);
    setError(res?.ok ? "" : t("error.network"));
    if (res?.ok) setData(await res.json());
  }, [t]);
  useEffect(() => {
    void load();
    void fetch("/api/products").then((r) => r.json()).then((answer: { products?: RuleProduct[] }) => setProducts(answer.products ?? [])).catch(() => undefined);
  }, [load]);

  const send: Send = async (body) => {
    const res = await fetch("/api/discounts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as (DiscountsPage & { messageHy?: string; messageRu?: string }) | null;
    if (res?.ok && answer) setData(answer);
    return res?.ok ? "" : (locale === "hy" ? answer?.messageHy : answer?.messageRu) || t(res ? "common.error" : "error.network");
  };
  const act = (body: object) => void send(body).then(setError);
  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  const productName = (id: string) => {
    const product = products.find((p) => p.id === id);
    return product ? (locale === "hy" ? product.nameHy : product.nameRu) || product.nameHy : "…";
  };
  const cost = (row: { receipts: number; discountAmd: number }) => t("disc.cost").replace("{days}", String(data?.days ?? 30)).replace("{sum}", money(row.discountAmd)).replace("{n}", String(row.receipts));

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.discounts")}</h1>
        <button type="button" className="btn btn-primary" onClick={() => (tab === "rules" ? setRule("new") : setPerson("new"))}>
          <Icon name="plus" size={18} /> {t(tab === "rules" ? "disc.newRule" : "disc.newCard")}
        </button>
      </div>
      <div className="segmented wide" role="tablist">
        {(["rules", "cards"] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            {t(id === "rules" ? "disc.tabRules" : "disc.tabCards")}
            {id === "cards" && data ? <span className="muted small"> {data.customers.length}</span> : null}
          </button>
        ))}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!data && !error ? <p className="muted">{t("common.loading")}</p> : null}

      {data && tab === "rules" ? (
        <>
          <p className="hint">{t("disc.promoHint")}</p>
          {rule ? <DiscountRuleForm key={rule === "new" ? "new" : rule.id} rule={rule === "new" ? undefined : rule} products={products} onSave={(next: Partial<DiscountRule>) => send({ action: "rule", rule: next })} onClose={() => setRule(null)} /> : null}
          {data.rules.length === 0 && !rule ? <div className="card empty">{t("disc.noRules")}</div> : null}
          {data.rules.map((row) => (
            <article key={row.id} className={row.isActive ? "card rule" : "card rule off"}>
              <strong className="rule-pct">−{row.pct} %</strong>
              <div>
                <b>{row.name}</b>
                <p>{targetText(row, t, locale, productName)}</p>
                <p className="muted">{whenText(row, t)}</p>
                {row.receipts > 0 ? <p className="muted">{cost(row)}</p> : null}
              </div>
              <div className="rule-actions">
                <label className="check">
                  <input type="checkbox" checked={row.isActive} onChange={(e: any) => act({ action: "rule", rule: { ...row, isActive: e.target.checked } })} />
                  <span>{t(row.isActive ? "disc.on" : "disc.off")}</span>
                </label>
                <button type="button" className="icon-btn" aria-label={`${t("disc.editRule")}: ${row.name}`} onClick={() => setRule(row)}><Icon name="edit" size={18} /></button>
                <ConfirmButton label={`${t("disc.delete")}: ${row.name}`} sure={t("disc.deleteSure")} onConfirm={() => act({ action: "deleteRule", id: row.id })}><Icon name="trash" size={18} /></ConfirmButton>
              </div>
            </article>
          ))}
          <section className="card">
            <h2>{t("disc.byHand")}</h2>
            <p className="hint">{t("disc.byHandHint")}</p>
            <div className="chips">
              {[...new Set([...LIMITS, data.cashierMax])].sort((a, b) => a - b).map((limit) => (
                <button key={limit} type="button" className={data.cashierMax === limit ? "active" : ""} aria-pressed={data.cashierMax === limit} onClick={() => act({ action: "settings", cashierMax: limit })}>
                  {limit === 0 ? t("disc.limitNone") : limit === 100 ? t("disc.limitAny") : `${limit} %`}
                </button>
              ))}
            </div>
            {data.other.manual.receipts > 0 ? <p className="muted">{cost(data.other.manual)}</p> : null}
          </section>
        </>
      ) : null}

      {data && tab === "cards" ? <Cards data={data} person={person} onPerson={setPerson} send={send} act={act} cost={cost} money={money} /> : null}
    </div>
  );
}

function Cards({ data, person, onPerson, send, act, cost, money }: {
  data: DiscountsPage;
  person: CustomerRow | "new" | null;
  onPerson: (row: CustomerRow | "new" | null) => void;
  send: Send;
  act: (body: object) => void;
  cost: (row: { receipts: number; discountAmd: number }) => string;
  money: (n: number) => string;
}) {
  const { t } = useLocale();
  const [query, setQuery] = useState("");
  const [newPct, setNewPct] = useState(String(data.newCardPct || ""));
  const [onlyDebtors, setOnlyDebtors] = useState(false);
  /** Чей долг раскрыт. */
  const [open, setOpen] = useState("");
  const debtors = data.customers.filter((c) => c.debtAmd !== 0);
  const withDebt = debtors.length > 0 || data.customers.some((c) => c.creditLimitAmd);
  const rows = (onlyDebtors ? debtors : data.customers).filter((c) => !query.trim() || findCustomers([c], query).length > 0);
  const { visible, left, more } = useMoreRows(rows, query);
  const saveNewPct = () => {
    const pct = Number(newPct.replace(",", ".") || 0);
    if (pct !== data.newCardPct) act({ action: "settings", newCardPct: pct });
  };
  return (
    <>
      <section className="card">
        <label className="field new-card-pct">
          {t("disc.newCardPct")}
          <input inputMode="decimal" placeholder="0" value={newPct} onChange={(e: any) => setNewPct(e.target.value.replace(/[^\d.,]/g, "").slice(0, 5))} onBlur={saveNewPct} onKeyDown={(e: any) => e.key === "Enter" && e.currentTarget.blur()} />
        </label>
        <p className="hint">{t("disc.newCardHint")} {t("disc.cardHint")}</p>
        {data.other.card.receipts > 0 ? <p className="muted">{cost(data.other.card)}</p> : null}
      </section>
      {person ? <CardForm key={person === "new" ? "new" : person.id} person={person === "new" ? undefined : person} customers={data.customers} pct={data.newCardPct} send={send} onClose={() => onPerson(null)} /> : null}
      {data.customers.length === 0 ? (
        person ? null : <div className="card empty">{t("disc.noCards")}</div>
      ) : (
        <>
          <label className="search-box">
            <Icon name="search" />
            <input placeholder={t("disc.findCustomer")} aria-label={t("disc.findCustomer")} value={query} onChange={(e: any) => setQuery(e.target.value)} />
          </label>
          {debtors.length > 0 ? (
            <div className="plan-bar">
              <div className="chips"><button type="button" className={onlyDebtors ? "active" : ""} aria-pressed={onlyDebtors} onClick={() => setOnlyDebtors(!onlyDebtors)}>{t("cr.debtors")}: {debtors.filter((c) => c.debtAmd > 0).length}</button></div>
              <span>{t("cr.total")}: <b>{money(debtors.reduce((sum, c) => sum + Math.max(0, c.debtAmd), 0))}</b></span>
            </div>
          ) : null}
          <div className="table-wrap">
            <table className="table stack report">
              <thead>
                <tr>
                  <th>{t("disc.customer")}</th>
                  <th>{t("disc.phone")}</th>
                  <th>{t("disc.code")}</th>
                  <th className="num">{t("disc.pct")}</th>
                  <th className="num">{t("disc.receipts")}</th>
                  <th className="num">{t("disc.bought")}</th>
                  {withDebt ? <th className="num">{t("cr.debt")}</th> : null}
                  <th aria-label={t("disc.editRule")} />
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <Fragment key={row.id}>
                  <tr>
                    <td><b>{row.name}</b>{row.note ? <div className="muted small">{row.note}</div> : null}</td>
                    <td data-label={t("disc.phone")}>{row.phone || "—"}</td>
                    <td data-label={t("disc.code")}>{row.code || "—"}</td>
                    <td data-label={t("disc.pct")} className="num">{row.wholesale ? <span className="tag">{t("wh.tag")}</span> : null} {row.pct || !row.wholesale ? `${row.pct} %` : null}</td>
                    <td data-label={t("disc.receipts")} className="num">{row.receipts}{row.lastAt ? <div className="muted small">{formatDate(row.lastAt)}</div> : null}</td>
                    <td data-label={t("disc.bought")} className="num">{money(row.totalAmd)}</td>
                    {withDebt ? (
                      <td data-label={t("cr.debt")} className="num">
                        {row.debtAmd || row.creditLimitAmd ? <button type="button" className="link-btn" aria-expanded={open === row.id} title={t("cr.history")} onClick={() => setOpen(open === row.id ? "" : row.id)}>{money(Math.abs(row.debtAmd))}</button> : "—"}
                        {row.debtAmd < 0 ? <div className="muted small">{t("cr.ahead")}</div> : row.creditLimitAmd ? <div className="muted small">/ {money(row.creditLimitAmd)}</div> : null}
                      </td>
                    ) : null}
                    <td className="actions">
                      <button type="button" className="icon-btn" aria-label={`${t("disc.editCard")}: ${row.name}`} onClick={() => onPerson(row)}><Icon name="edit" size={18} /></button>
                      <ConfirmButton label={`${t("disc.delete")}: ${row.name}`} sure={t("disc.deleteSure")} onConfirm={() => act({ action: "deleteCustomer", id: row.id })}><Icon name="trash" size={18} /></ConfirmButton>
                    </td>
                  </tr>
                  {open === row.id ? <tr className="debt-row"><td colSpan={8}><DebtHistory id={row.id} money={money} /></td></tr> : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <MoreButton left={left} onClick={more} />
        </>
      )}
    </>
  );
}

function CardForm({ person, customers, pct, send, onClose }: { person?: CustomerRow; customers: CustomerRow[]; pct: number; send: Send; onClose: () => void }) {
  const { t } = useLocale();
  const [form, setForm] = useState({ name: person?.name ?? "", phone: person?.phone ?? "", code: person?.code ?? "", note: person?.note ?? "", pct: String(person?.pct ?? (pct || "")) });
  const [wholesale, setWholesale] = useState(Boolean(person?.wholesale));
  const [limit, setLimit] = useState(String(person?.creditLimitAmd || ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const problem = await send({ action: "customer", customer: { ...form, wholesale, creditLimitAmd: Number(limit.replace(/\D/g, "") || 0), id: person?.id, pct: Number(form.pct.replace(",", ".") || 0) } });
    setBusy(false);
    setError(problem);
    if (!problem) onClose();
  }
  const input = (key: keyof typeof form, label: string, more: object = {}) => (
    <label className="field">
      {label}
      <input value={form[key]} onChange={(e: any) => setForm({ ...form, [key]: e.target.value })} {...more} />
    </label>
  );
  return (
    <form className="card" onSubmit={(e: any) => void save(e)}>
      <h2>{t(person ? "disc.editCard" : "disc.newCard")}</h2>
      <div className="pay-form">
        {input("name", t("disc.customer"), { required: true, maxLength: 120 })}
        {input("phone", t("disc.phone"), { type: "tel", maxLength: 30 })}
        {input("code", t("disc.code"), { maxLength: 60, placeholder: t("disc.codePlaceholder"), onKeyDown: (e: any) => { if (e.key === "Enter") e.preventDefault(); } })}
        {input("pct", t("disc.pct"), { required: !wholesale, inputMode: "decimal" })}
        {input("note", t("sup.note"), { maxLength: 300 })}
        <label className="field">
          {t("cr.limit")}
          <input inputMode="numeric" placeholder="0" value={limit} onChange={(e: any) => setLimit(e.target.value.replace(/\D/g, "").slice(0, 9))} />
        </label>
      </div>
      <p className="hint">{t("disc.codeHint")} {form.code.trim() ? null : <button type="button" className="link-btn" onClick={() => setForm({ ...form, code: newCustomerCode(customers) })}>{t("disc.makeCode")}</button>}</p>
      <p className="hint">{t("cr.limitHint")}</p>
      <label className="check">
        <input type="checkbox" checked={wholesale} onChange={(e: any) => setWholesale(e.target.checked)} />
        <span>{t("wh.customer")}</span>
      </label>
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="form-foot">
        <button type="submit" className="btn btn-primary" disabled={busy}>{t(busy ? "common.loading" : "disc.save")}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t("disc.cancel")}</button>
      </div>
    </form>
  );
}
