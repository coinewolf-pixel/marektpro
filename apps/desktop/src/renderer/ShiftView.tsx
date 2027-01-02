import { useState } from "react";
import { formatAmdAmount, type Locale } from "@marketpro/shared";
import type { ShiftRecord, ShiftTotals } from "../shared/types.js";
import { dt } from "./i18n";
import { periodOf, type ReportRange } from "./report-range";
import { useDeviceAction } from "./useDeviceAction";

export interface ShiftInfo {
  shift: ShiftRecord | null;
  totals: ShiftTotals | null;
}

const RANGES: ReportRange[] = ["shift", "today", "yesterday", "week", "month", "own"];

function when(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Число из поля: пустое поле остаётся пустым, а не превращается в ноль. */
function amountOf(text: string): number | null {
  const value = Number(text.replace(",", "."));
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Смена: живые итоги кассы, внесения и изъятия, X-отчёт за любой период и закрытие с Z-отчётом. */
export function ShiftView({ locale, info, onReload }: { locale: Locale; info: ShiftInfo | null; onReload: () => void }) {
  const [amount, setAmount] = useState("");
  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  const [range, setRange] = useState<ReportRange>("shift");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [done, setDone] = useState("");
  const { busy, error, run } = useDeviceAction(locale);
  const act = (action: () => Promise<unknown>, message = "") => {
    setDone("");
    void run(action).then((ok) => {
      if (!ok) return;
      setDone(message);
      onReload();
    });
  };
  const shift = info?.shift ?? null;
  const totals = info?.totals ?? null;
  const money = (n: number) => `${formatAmdAmount(n)} ֏`;
  const cash = amountOf(amount);
  const counted = amountOf(closing);
  const difference = totals && counted !== null ? counted - totals.expectedCashAmd : null;
  const period = periodOf(range, from, to);
  const row = (label: string, value: string, strong = false) => (
    <div className={strong ? "sum-row strong" : "sum-row"}><span>{label}</span><b>{value}</b></div>
  );

  return (
    <div className="view">
      <div className="page-head">
        <h2>{dt(locale, "tab.shift")}</h2>
        <span className={shift ? "tag ok" : "tag warn"}>{shift ? `${dt(locale, "shift.statusOpen")} · ${when(shift.openedAt)}` : dt(locale, "shift.statusClosed")}</span>
      </div>
      {error && <div className="pay-fail-banner error" role="alert">{error}</div>}
      {done && !error && <div className="success-banner" role="status">{done}</div>}
      {shift && totals && (
        <>
          <div className="stat-cards wide">
            <div className="stat-card"><span>{dt(locale, "shift.sales")} · {totals.salesCount}</span><strong>{money(totals.salesAmd)}</strong></div>
            <div className="stat-card"><span>{dt(locale, "shift.returns")} · {totals.returnsCount}</span><strong>{money(totals.returnsAmd)}</strong></div>
            <div className="stat-card"><span>{dt(locale, "shift.inDrawer")}</span><strong>{money(totals.expectedCashAmd)}</strong></div>
          </div>
          <section className="block shift-sums">
            {row(dt(locale, "shift.openingCash"), money(shift.openingCashAmd))}
            {row(dt(locale, "shift.cashSales"), money(totals.cashSalesAmd))}
            {row(dt(locale, "shift.cardSales"), money(totals.cardSalesAmd))}
            {row(dt(locale, "shift.cashReturns"), money(totals.cashReturnsAmd))}
            {row(dt(locale, "shift.cardReturns"), money(totals.cardReturnsAmd))}
            {totals.advancesCashAmd !== 0 ? row(dt(locale, "shift.cashAdvances"), money(totals.advancesCashAmd)) : null}
            {totals.advancesCardAmd !== 0 ? row(dt(locale, "shift.cardAdvances"), money(totals.advancesCardAmd)) : null}
            {row(dt(locale, "shift.cashIn"), money(totals.cashInAmd))}
            {row(dt(locale, "shift.cashOut"), money(totals.cashOutAmd))}
          </section>
        </>
      )}
      <div className="cards">
        {!shift && (
          <section className="block">
            <h3>{dt(locale, "shift.open")}</h3>
            <p className="hint">{dt(locale, "pay.needShift")}</p>
            <label>{dt(locale, "shift.openingCash")}<input type="number" min={0} value={opening} placeholder="0" onChange={(e) => setOpening(e.target.value)} /></label>
            <button className="accent" disabled={busy} onClick={() => act(() => window.marketpro.openShift(amountOf(opening) ?? 0))}>{dt(locale, "shift.open")}</button>
          </section>
        )}
        {shift && (
          <section className="block">
            <h3>{dt(locale, "shift.cashIn")} / {dt(locale, "shift.cashOut")}</h3>
            <label>{dt(locale, "shift.amount")}<input type="number" min={0} value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} /></label>
            <div className="row">
              <button disabled={busy || !cash} onClick={() => act(() => window.marketpro.cashOp(true, cash!, "in").then(() => setAmount("")))}>{dt(locale, "pos.cashIn")}</button>
              <button disabled={busy || !cash} onClick={() => act(() => window.marketpro.cashOp(false, cash!, "out").then(() => setAmount("")))}>{dt(locale, "pos.cashOut")}</button>
            </div>
          </section>
        )}
        <section className="block">
          <h3>{dt(locale, "pos.xReport")}</h3>
          <p className="hint">{dt(locale, "shift.xHint")}</p>
          <label>{dt(locale, "shift.period")}
            <select value={range} onChange={(e) => setRange(e.target.value as ReportRange)}>
              {RANGES.map((id) => <option key={id} value={id}>{dt(locale, `shift.range.${id}`)}</option>)}
            </select>
          </label>
          {range === "own" && (
            <div className="formgrid">
              <label>{dt(locale, "shift.from")}<input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
              <label>{dt(locale, "shift.to")}<input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
            </div>
          )}
          <button disabled={busy || period === null} onClick={() => act(() => window.marketpro.printXReport(period ?? undefined), dt(locale, "shift.printed"))}>{dt(locale, "shift.printX")}</button>
        </section>
        {shift && (
          <section className="block">
            <h3>{dt(locale, "shift.close")}</h3>
            <p className="hint">{dt(locale, "shift.zHint")}</p>
            <label>{dt(locale, "shift.closingCash")}<input type="number" min={0} value={closing} placeholder={totals ? String(totals.expectedCashAmd) : "0"} onChange={(e) => setClosing(e.target.value)} /></label>
            {difference !== null && row(dt(locale, difference === 0 ? "shift.match" : difference > 0 ? "shift.over" : "shift.short"), money(Math.abs(difference)), difference !== 0)}
            <button className="accent" disabled={busy || counted === null} onClick={() => act(() => window.marketpro.closeShift(counted!).then(() => setClosing("")), dt(locale, "shift.closed"))}>{dt(locale, "shift.close")} / {dt(locale, "pos.zReport")}</button>
          </section>
        )}
      </div>
    </div>
  );
}
