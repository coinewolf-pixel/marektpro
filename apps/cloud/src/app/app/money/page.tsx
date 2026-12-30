"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatAmdAmount, parsePrice } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoneySort } from "@/components/MoneySort";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { CloudI18nKey } from "@/lib/i18n";
import type { MoneyReport, OpenMoneyLine } from "@/lib/money";
import { EXPENSE_KINDS, kindKey, type ExpenseKind } from "@/lib/money-kinds";
import { dayOf, periodOf, type Period, type PeriodId } from "@/lib/period";
import { moneyRows } from "@/lib/report-tables";
import type { Expense } from "@/lib/types";

type Tab = "result" | "expenses" | "sort";
const PRESETS: Array<[PeriodId, CloudI18nKey]> = [["month", "rep.month"], ["lastMonth", "rep.lastMonth"], ["quarter", "rep.quarter"], ["year", "rep.year"]];
const day = (value: string) => value.split("-").reverse().join(".");

export default function MoneyPage() {
  const { t, locale } = useLocale();
  const [tab, setTab] = useState<Tab>("result");
  const [preset, setPreset] = useState<PeriodId | null>("month");
  const [period, setPeriod] = useState<Period>(() => periodOf("month"));
  const [data, setData] = useState<{ report: MoneyReport; expenses: Expense[] } | null>(null);
  const [open, setOpen] = useState<{ lines: OpenMoneyLine[]; suppliers: string[] } | null>(null);
  const [error, setError] = useState("");
  const valid = Boolean(period.from && period.to && period.from <= period.to);
  const query = `from=${period.from}&to=${period.to}&locale=${locale}`;

  const load = useCallback(async () => {
    const [report, lines] = await Promise.all([valid ? fetch(`/api/money?${query}`).catch(() => null) : null, fetch("/api/money?view=open").catch(() => null)]);
    if (valid) setError(report?.ok ? "" : t(report?.status === 400 ? "rep.badPeriod" : "error.network"));
    if (report?.ok) setData(await report.json());
    if (lines?.ok) setOpen(await lines.json());
  }, [query, valid, t]);
  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  const send = async (body: object): Promise<string> => {
    const res = await fetch("/api/money", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
    if (res?.ok) await load();
    return res?.ok ? "" : (locale === "hy" ? answer?.messageHy : answer?.messageRu) || t(res ? "common.error" : "error.network");
  };

  const money = (n: number) => `${formatAmdAmount(n).replace("-", "−")} ${t("common.amd")}`;
  const report = data?.report;
  const tabs: Array<[Tab, CloudI18nKey]> = [["result", "mon.tabResult"], ["expenses", "mon.tabExpenses"], ["sort", "mon.tabSort"]];

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.money")}</h1>
        {tab === "sort" ? null : (
          <a className={`btn btn-ghost ${valid ? "" : "disabled"}`} href={valid ? `/api/money?format=xlsx&${query}` : undefined} download>
            <Icon name="reports" size={18} /> Excel
          </a>
        )}
      </div>
      <div className="segmented wide" role="tablist">
        {tabs.map(([id, key]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            {t(key)}
            {id === "sort" && open && open.lines.length > 0 ? <span className="count-badge">{open.lines.length}</span> : null}
          </button>
        ))}
      </div>

      {tab === "sort" ? (
        open ? <MoneySort lines={open.lines} suppliers={open.suppliers} send={send} onSaved={load} /> : <p className="muted">{t("common.loading")}</p>
      ) : (
        <>
          <div className="report-period">
            <div className="chips" role="group" aria-label={t("rep.period")}>
              {PRESETS.map(([id, key]) => (
                <button
                  key={id}
                  type="button"
                  className={preset === id ? "active" : ""}
                  aria-pressed={preset === id}
                  onClick={() => {
                    setPreset(id);
                    setPeriod(periodOf(id));
                  }}
                >
                  {t(key)}
                </button>
              ))}
            </div>
            <div className="row dates">
              {(["from", "to"] as const).map((side) => (
                <input
                  key={side}
                  type="date"
                  aria-label={t(side === "from" ? "rep.from" : "rep.to")}
                  value={period[side]}
                  onChange={(e: any) => {
                    setPreset(null);
                    setPeriod({ ...period, [side]: e.target.value });
                  }}
                />
              ))}
            </div>
          </div>
          {error || !valid ? <p className="error">{error || t("rep.badPeriod")}</p> : null}
          {!data || !report ? <p className="muted">{t("common.loading")}</p> : null}

          {report && tab === "result" ? (
            <>
              <div className="table-wrap money-result">
                <table className="table report">
                  <tbody>
                    {moneyRows(report).map((row) => (
                      <tr key={row.key} className={row.strong ? "total" : ""}>
                        <td>{t(row.label)}</td>
                        <td className={`num ${row.key === "profit" ? (row.amountAmd < 0 ? "minus" : "plus") : ""}`}>{money(row.amountAmd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.noCostAmd > 0 ? <p className="banner warn">{t("mon.noCostHint").replace("{sum}", money(report.noCostAmd))}</p> : null}
              <p className="muted">
                {t("mon.resultHint")} {t("mon.suppliersPaid")}: <b>{money(report.suppliersAmd)}</b>.
              </p>
            </>
          ) : null}

          {data && tab === "expenses" ? <Expenses rows={data.expenses} send={send} onError={setError} /> : null}
        </>
      )}
    </div>
  );
}

function Expenses({ rows, send, onError }: { rows: Expense[]; send: (body: object) => Promise<string>; onError: (text: string) => void }) {
  const { t } = useLocale();
  const [kind, setKind] = useState<ExpenseKind | "">("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "bank">("cash");
  const [on, setOn] = useState(() => dayOf(Date.now()));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const { visible, left, more } = useMoreRows(rows, "");

  async function add(event: FormEvent) {
    event.preventDefault();
    const amountAmd = parsePrice(amount);
    if (!amountAmd || busy) return onError(amountAmd ? "" : t("common.error"));
    setBusy(true);
    const problem = await send({ action: "add", kind, amountAmd, method, day: on, note });
    setBusy(false);
    onError(problem);
    if (problem) return;
    setAmount("");
    setNote("");
  }

  return (
    <>
      <form className="card" onSubmit={(e: any) => void add(e)}>
        <div className="pay-form">
          <label className="field">
            {t("mon.kind")}
            <select required value={kind} onChange={(e: any) => setKind(e.target.value)}>
              <option value="">{t("mon.choose")}</option>
              {EXPENSE_KINDS.map((id) => (
                <option key={id} value={id}>
                  {t(kindKey(id))}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t("sup.amount")}
            <input inputMode="decimal" required value={amount} onChange={(e: any) => setAmount(e.target.value)} />
          </label>
          <div className="chips" role="group" aria-label={t("sup.method")}>
            {(["cash", "bank"] as const).map((id) => (
              <button key={id} type="button" className={method === id ? "active" : ""} aria-pressed={method === id} onClick={() => setMethod(id)}>
                {t(id === "cash" ? "sup.cash" : "sup.bank")}
              </button>
            ))}
          </div>
          <label className="field">
            {t("mon.day")}
            <input type="date" required max={dayOf(Date.now())} value={on} onChange={(e: any) => setOn(e.target.value)} />
          </label>
          <label className="field">
            {t("sup.note")}
            <input maxLength={300} value={note} onChange={(e: any) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("common.loading") : t("mon.add")}
          </button>
        </div>
      </form>
      {rows.length === 0 ? (
        <div className="card empty">{t("mon.empty")}</div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table stack report">
              <thead>
                <tr>
                  <th>{t("mon.kind")}</th>
                  <th>{t("mon.day")}</th>
                  <th>{t("sup.method")}</th>
                  <th>{t("mon.author")}</th>
                  <th className="num">{t("sup.amount")}</th>
                  <th aria-label={t("mon.cancel")} />
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <b>{t(kindKey(row.kind))}</b>
                      {row.note ? <div className="muted small">{row.note}</div> : null}
                    </td>
                    <td data-label={t("mon.day")}>{day(row.day)}</td>
                    <td data-label={t("sup.method")}>{t(row.method === "cash" ? "sup.cash" : "sup.bank")}</td>
                    <td data-label={t("mon.author")}>{row.author || "—"}</td>
                    <td data-label={t("sup.amount")} className="num">
                      {formatAmdAmount(row.amountAmd)}
                    </td>
                    <td className="actions">
                      <ConfirmButton label={t("mon.cancel")} sure={t("mon.cancelSure")} onConfirm={() => void send({ action: "cancel", id: row.id }).then(onError)}>
                        <Icon name="trash" size={18} />
                      </ConfirmButton>
                    </td>
                  </tr>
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
