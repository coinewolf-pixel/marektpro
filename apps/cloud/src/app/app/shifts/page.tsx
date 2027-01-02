"use client";

import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useEffect, useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { formatDateTime } from "@/lib/format";
import { useLocale } from "@/components/LocaleProvider";
import { BranchFilter, readStoredBranch } from "@/components/BranchFilter";
import { TillFilter, readStoredTill, tillQuery } from "@/components/TillFilter";

interface Shift {
  id: string;
  openedAt: string;
  closedAt: string | null;
  openingCashAmd: number;
  closingCashAmd: number | null;
  expectedCashAmd: number | null;
  salesCount: number;
  salesAmd: number;
  cashAmd: number;
  cardAmd: number;
  /** Внутри наличных и карты. */
  advancesAmd: number;
  returnsAmd: number;
}

export default function ShiftsPage() {
  const { t } = useLocale();
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [branchId, setBranchId] = useState("all");
  const [terminalId, setTerminalId] = useState("all");

  useEffect(() => {
    setBranchId(readStoredBranch());
    setTerminalId(readStoredTill());
  }, []);

  async function load() {
    const data = (await fetch(`/api/shifts${tillQuery(branchId, terminalId)}`).then((r) => r.json())) as { shifts: Shift[] };
    setShifts(data.shifts);
    setLoaded(true);
  }

  useEffect(() => {
    void load();
  }, [branchId, terminalId]);
  useAutoRefresh(load);

  const money = (n: number | null) => (n == null ? "—" : `${formatAmdAmount(n)} ${t("common.amd")}`);

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.shifts")}</h1>
        <div className="filters">
          <BranchFilter value={branchId} onChange={setBranchId} />
          <TillFilter value={terminalId} branchId={branchId} onChange={setTerminalId} />
        </div>
      </div>
      <p className="hint">{t("shifts.note")}</p>
      {loaded && shifts.length === 0 ? <div className="card empty">{t("shifts.empty")}</div> : null}
      {shifts.length > 0 ? (
        <div className="table-wrap">
          <table className="table stack">
            <thead>
              <tr>
                <th>{t("shifts.period")}</th>
                <th className="num">{t("shifts.sales")}</th>
                <th className="num">{t("shifts.cash")}</th>
                <th className="num">{t("shifts.card")}</th>
                <th className="num">{t("shifts.returns")}</th>
                <th className="num">{t("shifts.expected")}</th>
                <th className="num">{t("shifts.actual")}</th>
                <th className="num">{t("shifts.difference")}</th>
              </tr>
            </thead>
            <tbody>
              {shifts.map((s) => (
                <tr key={s.id}>
                  <td data-label={t("shifts.period")}>
                    {formatDateTime(s.openedAt)} →{" "}
                    {s.closedAt ? formatDateTime(s.closedAt) : <span className="tag ok">{t("shifts.now")}</span>}
                  </td>
                  <td data-label={t("shifts.sales")} className="num">
                    {money(s.salesAmd)} <span className="muted">· {s.salesCount}</span>
                  </td>
                  <td data-label={t("shifts.cash")} className="num">
                    {money(s.cashAmd)}
                  </td>
                  <td data-label={t("shifts.card")} className="num">
                    {money(s.cardAmd)}
                    {s.advancesAmd ? <div className="muted small">{t("shifts.advances")}: {money(s.advancesAmd)}</div> : null}
                  </td>
                  <td data-label={t("shifts.returns")} className="num">
                    {money(s.returnsAmd)}
                  </td>
                  <td data-label={t("shifts.expected")} className="num">
                    {money(s.expectedCashAmd)}
                  </td>
                  <td data-label={t("shifts.actual")} className="num">
                    {money(s.closingCashAmd)}
                  </td>
                  <td data-label={t("shifts.difference")} className="num">
                    {s.closingCashAmd == null || s.expectedCashAmd == null ? "—" : <Difference value={s.closingCashAmd - s.expectedCashAmd} text={money(s.closingCashAmd - s.expectedCashAmd)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/** Недостача красным, излишек жёлтым. Доли драма наличными не сдать, поэтому они не недостача. */
function Difference({ value, text }: { value: number; text: string }) {
  if (Math.abs(value) < 1) return <>0</>;
  return <span className={value < 0 ? "tag bad" : "tag warn"}>{value > 0 ? "+" : ""}{text}</span>;
}
