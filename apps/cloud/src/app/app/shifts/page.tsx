"use client";

import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useEffect, useState } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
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
}

export default function ShiftsPage() {
  const { t } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [current, setCurrent] = useState<Shift | null>(null);
  const [cash, setCash] = useState(0);
  const [branchId, setBranchId] = useState("all");
  const [terminalId, setTerminalId] = useState("all");
  const admin = hasPermission(role, "shift_admin");

  useEffect(() => {
    setBranchId(readStoredBranch());
    setTerminalId(readStoredTill());
  }, []);

  async function load() {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    const data = (await fetch(`/api/shifts${tillQuery(branchId, terminalId)}`).then((r) => r.json())) as { shifts: Shift[]; current: Shift | null };
    setShifts(data.shifts);
    setCurrent(data.current);
  }

  useEffect(() => {
    void load();
  }, [branchId, terminalId]);
  useAutoRefresh(load);

  async function post(body: Record<string, unknown>) {
    await fetch("/api/shifts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, branchId, terminalId: terminalId === "all" ? undefined : terminalId }),
    });
    await load();
  }

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.shifts")}</h1>
      <BranchFilter value={branchId} onChange={setBranchId} />
      <TillFilter value={terminalId} branchId={branchId} onChange={setTerminalId} />
      <div className="card">
        <p>{current ? t("dash.shiftOpen") : t("dash.shiftClosed")}</p>
        {!current ? (
          <button className="btn btn-primary" type="button" onClick={() => void post({ action: "open", openingCashAmd: cash })}>
            {t("shifts.open")}
          </button>
        ) : null}
        {admin && current ? (
          <div className="grid-2">
            <label className="field">
              {t("shifts.actual")}
              <input type="number" value={cash} onChange={(e: any) => setCash(Number((e.target as HTMLInputElement).value))} />
            </label>
            <div className="paygrid">
              <button type="button" onClick={() => void post({ action: "cash", isCashIn: true, amountAmd: cash })}>
                {t("shifts.cashIn")}
              </button>
              <button type="button" onClick={() => void post({ action: "cash", isCashIn: false, amountAmd: cash })}>
                {t("shifts.cashOut")}
              </button>
              <button type="button" onClick={() => void post({ action: "close", closingCashAmd: cash })}>
                {t("shifts.close")}
              </button>
            </div>
          </div>
        ) : null}
        {admin ? (
          <p className="muted">
            {t("shifts.x")} / {t("shifts.z")}
          </p>
        ) : null}
      </div>
      <table className="table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>{t("shifts.open")}</th>
            <th>{t("shifts.expected")}</th>
            <th>{t("shifts.actual")}</th>
          </tr>
        </thead>
        <tbody>
          {shifts.map((s) => (
            <tr key={s.id}>
              <td>
                {s.openedAt.slice(0, 19)} → {s.closedAt?.slice(0, 19) ?? "…"}
              </td>
              <td>{s.expectedCashAmd ?? "—"}</td>
              <td>{s.closingCashAmd ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
