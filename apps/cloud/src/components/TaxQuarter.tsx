"use client";

import { useCallback, useEffect, useState } from "react";
import { formatAmdAmount, parsePrice } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useMakesOwn } from "@/components/MakesOwn";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { kindKey } from "@/lib/money-kinds";
import { dayOf, isQuarter, quarterOf, shiftQuarter } from "@/lib/period";
import { makeTaxRows, taxRows } from "@/lib/report-tables";
import type { TaxPurchase, TaxQuarterReport } from "@/lib/tax-quarter";
import type { TaxRegime } from "@/lib/types";

const SHOWN = 4;
const ROMAN = ["I", "II", "III", "IV"];
/** Эти строки расчёта вписывает человек. */
const TYPED = ["extraSalesAmd", "extraCostsAmd", "carriedAmd", "makeExtraSalesAmd", "makeExtraCostsAmd", "makeCarriedAmd"] as const;
type Typed = (typeof TYPED)[number];
const isTyped = (key: string): key is Typed => TYPED.includes(key as Typed);

const day = (value: string) => value.split("-").reverse().join(".");

export const currentQuarter = () => quarterOf(dayOf(Date.now()));

interface Answer {
  regime: TaxRegime;
  report: TaxQuarterReport | null;
  leftBeforeAmd: number;
  /** Остаток расходов прошлого квартала у своего производства. */
  makeLeftBeforeAmd: number;
}

/** Налог с оборота за квартал: программа считает по своим данным, человек добавляет остальное. */
export function TaxQuarter({ quarter, onQuarter }: { quarter: string; onQuarter: (quarter: string) => void }) {
  const { t, locale } = useLocale();
  const makesOwn = useMakesOwn();
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const now = currentQuarter();
  const quarters = Array.from({ length: SHOWN }, (_, i) => shiftQuarter(now, -i)).filter(isQuarter);
  const name = (id: string) => t("tq.quarter").replace("{q}", ROMAN[Number(id.slice(5)) - 1]!).replace("{year}", id.slice(0, 4));
  const money = (n: number) => `${formatAmdAmount(n).replace("-", "−")} ${t("common.amd")}`;

  const load = useCallback(async () => {
    const res = await fetch(`/api/money/tax?quarter=${quarter}`).catch(() => null);
    setError(res?.ok ? "" : t("error.network"));
    if (res?.ok) setData(await res.json());
  }, [quarter, t]);
  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  const send = async (body: object) => {
    const res = await fetch("/api/money/tax", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (res?.ok) return load();
    const answer = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string } | null;
    setError((locale === "hy" ? answer?.messageHy : answer?.messageRu) || t(res ? "common.error" : "error.network"));
  };
  const save = (change: object) => send({ action: "save", quarter, ...change });

  const report = data?.report?.quarter === quarter ? data.report : null;
  return (
    <>
      <div className="chips" role="group" aria-label={t("rep.period")}>
        {quarters.map((id) => (
          <button key={id} type="button" className={id === quarter ? "active" : ""} aria-pressed={id === quarter} onClick={() => onQuarter(id)}>
            {name(id)}
          </button>
        ))}
      </div>
      {data ? (
        <div className="tax-head">
          <label className="field">
            {t("auth.taxRegime")}
            <select value={data.regime} onChange={(e: any) => void send({ action: "regime", regime: e.target.value })}>
              <option value="turnover">{t("auth.taxTurnover")}</option>
              <option value="vat">{t("auth.taxVat")}</option>
              <option value="micro">{t("auth.taxMicro")}</option>
            </select>
          </label>
          {report ? (
            <a className="btn btn-ghost" href={`/api/money/tax?format=xlsx&quarter=${quarter}&locale=${locale}`} download>
              <Icon name="reports" size={18} /> Excel
            </a>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {data && data.regime !== "turnover" ? <div className="card empty">{t("tq.otherRegime")}</div> : !report && !error ? <p className="muted">{t("common.loading")}</p> : null}

      {data && report ? (
        <>
          <div className="stats">
            <div className="stat main">
              <span>{t("tq.tax")}</span>
              <b>{money(report.totalTaxAmd)}</b>
              <small>{t("tq.due").replace("{day}", day(report.dueDay))}</small>
            </div>
            <div className="stat">
              <span>{t("mon.revenue")}</span>
              <b>{money(report.baseAmd + (report.make?.baseAmd ?? 0))}</b>
            </div>
            <div className="stat">
              <span>{t("tq.costs")}</span>
              <b>{money(report.costsAmd + (report.make?.costsAmd ?? 0))}</b>
            </div>
          </div>
          {report.open ? <p className="muted">{t("tq.open")}</p> : null}
          {report.couldSaveAmd > 0 ? <p className="banner warn">{t("tq.noDoc").replace("{sum}", money(report.uncountedAmd)).replace("{save}", money(report.couldSaveAmd))}</p> : null}
          {makesOwn && !report.make ? <p className="banner">{t("tq.needRecipes")}</p> : null}
          {!report.make && report.atFloor ? <p className="banner">{t("tq.atFloor")}</p> : null}

          {report.make ? <h2>{t("tq.makeTitle")}</h2> : null}
          {report.make?.atFloor ? <p className="banner">{t("tq.makeFloor")}</p> : null}
          {report.make ? <TaxTable rows={makeTaxRows(report.make)} quarter={quarter} left={{ key: "makeCarriedAmd", sum: data.makeLeftBeforeAmd, now: report.make.carriedAmd }} save={save} money={money} onBad={() => setError(t("common.error"))} /> : null}
          {report.make ? <h2>{t("tq.tradeTitle")}</h2> : null}
          {report.make && report.atFloor ? <p className="banner">{t("tq.atFloor")}</p> : null}
          <TaxTable rows={taxRows(report)} quarter={quarter} left={{ key: "carriedAmd", sum: data.leftBeforeAmd, now: report.carriedAmd }} save={save} money={money} onBad={() => setError(t("common.error"))} />

          <section className="card">
            <h2>{t("tq.kindsTitle")}</h2>
            <p className="hint">{t(report.make ? "tq.kindsHintMake" : "tq.kindsHint")}</p>
            {report.expenses.length === 0 ? <p className="muted">{t("tq.kindsEmpty")}</p> : null}
            {report.expenses.map((row) => (
              report.make ? (
                <label key={row.kind} className="tax-kind">
                  <select aria-label={t(kindKey(row.kind))} value={row.use} onChange={(e: any) => void save({ kind: { id: row.kind, use: e.target.value } })}>
                    <option value="none">{t("tq.no")}</option>
                    <option value="trade">{t("tq.useTrade")}</option>
                    <option value="make">{t("tq.useMake")}</option>
                  </select>
                  <span>{t(kindKey(row.kind))}</span>
                  <b>{money(row.amountAmd)}</b>
                </label>
              ) : (
              <label key={row.kind} className="check tax-kind">
                <input type="checkbox" checked={row.counted} onChange={(e: any) => void save({ kind: { id: row.kind, counted: e.target.checked } })} />
                <span>{t(kindKey(row.kind))}</span>
                <b>{money(row.amountAmd)}</b>
              </label>
              )
            ))}
          </section>

          <section className="card">
            <h2>{t("tq.purchasesTitle")}</h2>
            <p className="hint">{t("tq.purchasesHint")}</p>
            {report.purchases.length === 0 ? <p className="muted">{t("tq.purchasesEmpty")}</p> : <Purchases key={quarter} rows={report.purchases} onMark={(id, counted) => void save({ mark: { id, counted } })} />}
          </section>
          <p className="muted">{t(report.make ? "tq.makeNote" : "tq.note")}</p>
        </>
      ) : null}
    </>
  );
}

/** Таблица расчёта: торговля и своё производство выглядят одинаково. */
function TaxTable({ rows, quarter, left, save, money, onBad }: {
  rows: ReturnType<typeof taxRows>;
  quarter: string;
  /** Расходы, оставшиеся с прошлого квартала: программа предлагает, вписывает человек. */
  left: { key: Typed; sum: number; now: number };
  save: (change: object) => Promise<void>;
  money: (n: number) => string;
  onBad: () => void;
}) {
  const { t } = useLocale();
  return (
    <div className="table-wrap money-result tax-result">
      <table className="table report">
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className={row.strong ? "total" : ""}>
              <td>
                {t(row.label)}
                {row.key === left.key && left.sum > 0 && left.sum !== left.now ? (
                  <button type="button" className="link-btn" onClick={() => void save({ [left.key]: left.sum })}>
                    {t("tq.useLeft").replace("{sum}", money(left.sum))}
                  </button>
                ) : null}
              </td>
              <td className="num">
                {isTyped(row.key) ? <SumInput key={`${quarter}:${row.amountAmd}`} label={t(row.label)} value={row.amountAmd} onSave={(sum) => void save({ [row.key]: sum })} onBad={onBad} /> : money(row.amountAmd)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SumInput({ label, value, onSave, onBad }: { label: string; value: number; onSave: (sum: number) => void; onBad: () => void }) {
  const [text, setText] = useState(value ? String(value) : "");
  const done = () => {
    const sum = text.trim() === "" ? 0 : parsePrice(text);
    if (sum === null) return onBad();
    if (sum !== value) onSave(sum);
  };
  return <input inputMode="decimal" aria-label={label} placeholder="0" value={text} onChange={(e: any) => setText(e.target.value)} onBlur={done} onKeyDown={(e: any) => e.key === "Enter" && e.currentTarget.blur()} />;
}

function Purchases({ rows, onMark }: { rows: TaxPurchase[]; onMark: (id: string, counted: boolean) => void }) {
  const { t } = useLocale();
  const { visible, left, more } = useMoreRows(rows, "");
  return (
    <>
      <div className="table-wrap">
        <table className="table stack report">
          <thead>
            <tr>
              <th>{t("mon.supplierName")}</th>
              <th>{t("tq.number")}</th>
              <th>{t("mon.day")}</th>
              <th className="num">{t("sup.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id}>
                <td>
                  <label className="check">
                    <input type="checkbox" checked={row.counted} onChange={(e: any) => onMark(row.id, e.target.checked)} />
                    <b>{row.supplier || "—"}</b>
                  </label>
                </td>
                <td data-label={t("tq.number")}>{row.number || <span className="muted">{t("tq.noNumber")}</span>}</td>
                <td data-label={t("mon.day")}>{day(row.day)}</td>
                <td data-label={t("sup.amount")} className="num">
                  {formatAmdAmount(row.amountAmd).replace("-", "−")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreButton left={left} onClick={more} />
    </>
  );
}
