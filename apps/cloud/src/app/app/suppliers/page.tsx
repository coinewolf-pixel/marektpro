"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatAmdAmount, hasPermission, parsePrice, sumMoney, supplierKey, type Role } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { TaxAccountCard } from "@/components/TaxAccountCard";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { formatDate } from "@/lib/format";
import { dayOf, periodOf, type Period } from "@/lib/period";
import { statementColumns } from "@/lib/report-tables";
import type { Statement, SupplierBalance } from "@/lib/suppliers";
import type { SupplierPayment } from "@/lib/types";

type Answer = { ok: boolean; message: string };

export default function SuppliersPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role | null>(null);
  const [rows, setRows] = useState<SupplierBalance[] | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const canPay = role ? hasPermission(role, "payables") : false;

  useEffect(() => {
    void fetch("/api/auth/me")
      .then((r) => r.json())
      .then((me: { user?: { role: Role } }) => setRole(me.user?.role ?? null))
      .catch(() => undefined);
  }, []);
  const load = useCallback(async () => {
    const res = await fetch("/api/suppliers").catch(() => null);
    setError(res?.ok ? "" : t("error.network"));
    if (res?.ok) setRows(((await res.json()) as { suppliers: SupplierBalance[] }).suppliers);
  }, [t]);
  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  const send = async (body: object): Promise<Answer> => {
    const res = await fetch("/api/suppliers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
    if (res?.ok) await load();
    return { ok: Boolean(res?.ok), message: res?.ok ? "" : (locale === "hy" ? data?.messageHy : data?.messageRu) || t(res ? "common.error" : "error.network") };
  };

  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  const needle = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => `${r.name} ${r.tin} ${r.phone}`.toLowerCase().includes(needle));
  const { visible, left, more } = useMoreRows(shown, q);
  if (!rows) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;
  const picked = rows.find((r) => r.key === open);
  if (picked) return <SupplierView key={picked.key} supplier={picked} canPay={canPay} send={send} onBack={() => setOpen(null)} onRenamed={setOpen} />;

  const debt = sumMoney(rows.filter((r) => r.debtAmd > 0).map((r) => r.debtAmd));
  const advance = sumMoney(rows.filter((r) => r.debtAmd < 0).map((r) => -r.debtAmd));
  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.suppliers")}</h1>
        {canPay ? (
          <button type="button" className="btn btn-primary" onClick={() => setAdding(!adding)}>
            <Icon name="plus" size={18} /> {t("sup.add")}
          </button>
        ) : null}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {adding ? (
        <CardForm
          supplier={null}
          onSave={async (values) => {
            const answer = await send({ action: "save", ...values });
            if (answer.ok) setAdding(false);
            return answer;
          }}
        />
      ) : null}
      {role && hasPermission(role, "tax_account") && !hasPermission(role, "shift_admin") ? <TaxAccountCard /> : null}
      {rows.length === 0 ? (
        <div className="card empty">{t("sup.empty")}</div>
      ) : (
        <>
          <div className="stats">
            <div className="stat main">
              <span>{t("sup.debtTotal")}</span>
              <b>{money(debt)}</b>
            </div>
            {advance > 0 ? (
              <div className="stat">
                <span>{t("sup.advance")}</span>
                <b>{money(advance)}</b>
              </div>
            ) : null}
          </div>
          {rows.some((r) => r.oldDeliveries > 0) ? <p className="hint">{t("sup.oldHint")}</p> : null}
          <label className="search-box">
            <Icon name="search" />
            <input placeholder={t("sup.search")} aria-label={t("sup.search")} value={q} onChange={(e: any) => setQ(e.target.value)} />
          </label>
          <div className="table-wrap">
            <table className="table stack report">
              <thead>
                <tr>
                  <th>{t("rep.supplier")}</th>
                  <th className="num">{t("sup.received")}</th>
                  <th className="num">{t("sup.returned")}</th>
                  <th className="num">{t("sup.paid")}</th>
                  <th className="num">{t("sup.debt")}</th>
                  <th className="num">{t("sup.last")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.key} className="supplier-row" onClick={() => setOpen(r.key)}>
                    <td>
                      <button type="button" className="link-btn plain" onClick={() => setOpen(r.key)}>
                        <b>{r.name}</b>
                      </button>
                      <div className="muted small">{[r.tin && `${t("sup.tin")} ${r.tin}`, r.phone].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td data-label={t("sup.received")} className="num">
                      {money(r.receivedAmd)}
                    </td>
                    <td data-label={t("sup.returned")} className="num">
                      {money(r.returnedAmd)}
                    </td>
                    <td data-label={t("sup.paid")} className="num">
                      {money(r.paidAmd)}
                    </td>
                    <td data-label={t("sup.debt")} className="num">
                      <span className={r.debtAmd > 0 ? "tag warn" : "tag ok"}>{money(r.debtAmd)}</span>
                    </td>
                    <td data-label={t("sup.last")} className="num">
                      {r.lastAt ? formatDate(r.lastAt) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MoreButton left={left} onClick={more} />
        </>
      )}
    </div>
  );
}

/** Один поставщик: долг, оплата, сверка за период и карточка. */
function SupplierView({ supplier, canPay, send, onBack, onRenamed }: { supplier: SupplierBalance; canPay: boolean; send: (body: object) => Promise<Answer>; onBack: () => void; onRenamed: (key: string) => void }) {
  const { t, locale } = useLocale();
  const [period, setPeriod] = useState<Period>(() => periodOf("quarter"));
  const [data, setData] = useState<(Statement & { payments: SupplierPayment[] }) | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "bank">("cash");
  const [paidOn, setPaidOn] = useState(() => dayOf(Date.now()));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const valid = Boolean(period.from && period.to && period.from <= period.to);
  const query = `key=${encodeURIComponent(supplier.key)}&from=${period.from}&to=${period.to}&locale=${locale}`;

  const load = useCallback(async () => {
    if (!valid) return;
    const res = await fetch(`/api/suppliers/statement?${query}`).catch(() => null);
    if (res?.ok) setData(await res.json());
    else setError(t("error.network"));
  }, [query, valid, t]);
  useEffect(() => {
    void load();
  }, [load, supplier.debtAmd]);

  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  const columns = statementColumns(t);
  const payments = new Map((data?.payments ?? []).map((p) => [p.id, p]));

  async function pay(event: FormEvent) {
    event.preventDefault();
    const amountAmd = parsePrice(amount);
    if (!amountAmd || busy) return setError(amountAmd ? "" : t("common.error"));
    setBusy(true);
    const answer = await send({ action: "pay", key: supplier.key, amountAmd, method, paidOn, note });
    setBusy(false);
    setError(answer.message);
    if (!answer.ok) return;
    setAmount("");
    setNote("");
    await load();
  }

  return (
    <div className="page">
      <button type="button" className="link-btn" onClick={onBack}>
        ← {t("sup.backToList")}
      </button>
      <div className="page-head">
        <div>
          <h1>{supplier.name}</h1>
          <p className="muted">{[supplier.tin && `${t("sup.tin")} ${supplier.tin}`, supplier.phone, supplier.note].filter(Boolean).join(" · ")}</p>
        </div>
        {canPay ? (
          <button type="button" className="btn btn-ghost" onClick={() => setEditing(!editing)}>
            <Icon name="edit" size={18} /> {t("sup.card")}
          </button>
        ) : null}
      </div>
      {editing ? (
        <CardForm
          supplier={supplier}
          onSave={async (values) => {
            const answer = await send({ action: "save", key: supplier.key, ...values });
            if (answer.ok) {
              setEditing(false);
              const saved = supplierKey(values.name);
              if (saved !== supplier.key) onRenamed(saved);
            }
            return answer;
          }}
        />
      ) : null}
      <div className="stats">
        <div className="stat main">
          <span>{t("sup.debt")}</span>
          <b>{money(supplier.debtAmd)}</b>
        </div>
        <div className="stat">
          <span>{t("sup.received")}</span>
          <b>{money(supplier.receivedAmd)}</b>
        </div>
        <div className="stat">
          <span>{t("sup.returned")}</span>
          <b>{money(supplier.returnedAmd)}</b>
        </div>
        <div className="stat">
          <span>{t("sup.paid")}</span>
          <b>{money(supplier.paidAmd)}</b>
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      {canPay ? (
        <form className="card" onSubmit={(e: any) => void pay(e)}>
          <h2>{t("sup.pay")}</h2>
          <div className="pay-form">
            <label className="field">
              {t("sup.amount")}
              <input inputMode="decimal" required value={amount} placeholder={supplier.debtAmd > 0 ? formatAmdAmount(supplier.debtAmd) : ""} onChange={(e: any) => setAmount(e.target.value)} />
            </label>
            <div className="chips" role="group" aria-label={t("sup.method")}>
              {(["cash", "bank"] as const).map((id) => (
                <button key={id} type="button" className={method === id ? "active" : ""} aria-pressed={method === id} onClick={() => setMethod(id)}>
                  {t(id === "cash" ? "sup.cash" : "sup.bank")}
                </button>
              ))}
            </div>
            <label className="field">
              {t("sup.payDay")}
              <input type="date" required max={dayOf(Date.now())} value={paidOn} onChange={(e: any) => setPaidOn(e.target.value)} />
            </label>
            <label className="field">
              {t("sup.note")}
              <input maxLength={200} value={note} onChange={(e: any) => setNote(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? t("common.loading") : t("sup.pay")}
            </button>
          </div>
          <p className="muted small">{t("sup.payHint")}</p>
        </form>
      ) : null}

      <div className="report-period">
        <h2>{t("sup.statement")}</h2>
        <div className="row dates">
          {(["from", "to"] as const).map((side) => (
            <input key={side} type="date" aria-label={t(side === "from" ? "rep.from" : "rep.to")} value={period[side]} onChange={(e: any) => setPeriod({ ...period, [side]: e.target.value })} />
          ))}
          <a className="btn btn-ghost btn-sm" href={valid ? `/api/suppliers/statement?format=xlsx&${query}` : undefined} download>
            <Icon name="reports" size={18} /> Excel
          </a>
        </div>
      </div>
      {!valid ? <p className="error">{t("rep.badPeriod")}</p> : null}
      {data ? (
        <div className="table-wrap">
          <table className="table stack report">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.label} className={c.kind === "text" ? "" : "num"}>
                    {t(c.label)}
                  </th>
                ))}
                {canPay ? <th aria-label={t("sup.cancelPay")} /> : null}
              </tr>
            </thead>
            <tbody>
              <tr className="total">
                <td colSpan={4}>{t("sup.opening")}</td>
                <td className="num">{money(data.openingAmd)}</td>
                {canPay ? <td className="wide-only" /> : null}
              </tr>
              {data.lines.map((line) => (
                <tr key={line.id}>
                  {columns.map((c, i) => {
                    const value = c.value(line);
                    return (
                      <td key={c.label} data-label={i === 0 ? undefined : t(c.label)} className={`${c.kind === "text" ? "" : "num"} ${value === null ? "wide-only" : ""}`}>
                        {value === null ? "" : typeof value === "number" ? formatAmdAmount(value) : value}
                      </td>
                    );
                  })}
                  {canPay ? (
                    <td className="actions">
                      {payments.has(line.id) ? (
                        <ConfirmButton label={t("sup.cancelPay")} sure={t("sup.cancelPaySure")} onConfirm={() => void send({ action: "cancelPayment", id: line.id }).then((a) => (setError(a.message), load()))}>
                          <Icon name="trash" size={18} />
                        </ConfirmButton>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
              {data.lines.length === 0 ? (
                <tr>
                  <td colSpan={canPay ? 6 : 5} className="muted">
                    {t("sup.noMoves")}
                  </td>
                </tr>
              ) : null}
              <tr className="total">
                <td colSpan={4}>{t("sup.closing")}</td>
                <td className="num">{money(data.closingAmd)}</td>
                {canPay ? <td className="wide-only" /> : null}
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{t("common.loading")}</p>
      )}
    </div>
  );
}

interface CardValues {
  name: string;
  tin: string;
  phone: string;
  note: string;
  openingAmd: number;
}

function CardForm({ supplier, onSave }: { supplier: SupplierBalance | null; onSave: (values: CardValues) => Promise<Answer> }) {
  const { t } = useLocale();
  const [form, setForm] = useState({ name: supplier?.name ?? "", tin: supplier?.tin ?? "", phone: supplier?.phone ?? "", note: supplier?.note ?? "", opening: supplier?.openingAmd ? String(supplier.openingAmd) : "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: any) => setForm({ ...form, [key]: e.target.value }) });

  async function save(event: FormEvent) {
    event.preventDefault();
    const clean = form.opening.trim().replace(/^[−–]/, "-");
    const size = clean ? parsePrice(clean.replace(/^-/, "")) : 0;
    if (size === null || busy) return setError(t("common.error"));
    setBusy(true);
    const answer = await onSave({ name: form.name, tin: form.tin.trim(), phone: form.phone, note: form.note, openingAmd: clean.startsWith("-") ? -size : size });
    setBusy(false);
    setError(answer.message);
  }

  return (
    <form className="card" onSubmit={(e: any) => void save(e)}>
      {error ? <p className="error">{error}</p> : null}
      <div className="grid-2">
        <label className="field">
          {t("rep.supplier")}
          <input required maxLength={120} {...field("name")} />
        </label>
        <label className="field">
          {t("sup.tin")}
          <input inputMode="numeric" maxLength={8} {...field("tin")} />
        </label>
        <label className="field">
          {t("sup.phone")}
          <input maxLength={40} {...field("phone")} />
        </label>
        <label className="field">
          {t("sup.openingDebt")}
          <input inputMode="text" {...field("opening")} />
        </label>
      </div>
      <label className="field">
        {t("sup.note")}
        <input maxLength={300} {...field("note")} />
      </label>
      <p className="muted small">{t("sup.openingHint")}</p>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? t("common.loading") : t("sup.save")}
      </button>
    </form>
  );
}
