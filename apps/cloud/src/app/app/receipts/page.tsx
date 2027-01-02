"use client";

import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useEffect, useState } from "react";
import { formatAmdAmount, hasPermission, type Role } from "@marketpro/shared";
import { formatDateTime } from "@/lib/format";
import { useLocale } from "@/components/LocaleProvider";
import { BranchFilter, readStoredBranch } from "@/components/BranchFilter";
import { TillFilter, readStoredTill, tillQuery } from "@/components/TillFilter";

interface Receipt {
  id: string;
  type: string;
  totalAmd: number;
  cashAmd: number;
  cardAmd: number;
  prepaidAmd?: number;
  creditAmd?: number;
  idramAmd: number;
  hdmRseq: number | null;
  hdmFiscal: string | null;
  createdAt: string;
  items: Array<{ rpid: number; productName: string; qty: number; adgCode: string }>;
}

export default function ReceiptsPage() {
  const { t } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [branchId, setBranchId] = useState("all");
  const [terminalId, setTerminalId] = useState("all");
  const canReturn = hasPermission(role, "pos_return");

  useEffect(() => {
    setBranchId(readStoredBranch());
    setTerminalId(readStoredTill());
  }, []);

  async function page(before?: string) {
    const query = tillQuery(branchId, terminalId);
    const url = `/api/receipts${query}${before ? `${query ? "&" : "?"}before=${encodeURIComponent(before)}` : ""}`;
    return (await fetch(url).then((r) => r.json())) as { receipts: Receipt[]; more: boolean };
  }

  /** Новые чеки встают сверху, а уже открытые старые страницы остаются на месте. */
  async function load(fresh = false) {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    const data = await page();
    setReceipts((shown) => {
      if (fresh || shown.length <= data.receipts.length) return data.receipts;
      const latest = new Set(data.receipts.map((r) => r.id));
      return [...data.receipts, ...shown.filter((r) => !latest.has(r.id))];
    });
    if (fresh || receipts.length <= data.receipts.length) setMore(data.more);
    setLoaded(true);
  }

  async function loadMore() {
    const last = receipts[receipts.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const data = await page(last.createdAt);
      const known = new Set(receipts.map((r) => r.id));
      const older = data.receipts.filter((r) => !known.has(r.id));
      setReceipts((shown) => [...shown, ...older]);
      setMore(data.more && older.length > 0);
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    void load(true);
  }, [branchId, terminalId]);
  useAutoRefresh(() => load());

  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("receipts.journal")}</h1>
        <div className="filters">
          <BranchFilter value={branchId} onChange={setBranchId} />
          <TillFilter value={terminalId} branchId={branchId} onChange={setTerminalId} />
        </div>
      </div>
      {canReturn ? <p className="hint">{t("receipts.returnNote")}</p> : null}
      {loaded && receipts.length === 0 ? <div className="card empty">{t("receipts.empty")}</div> : null}
      {receipts.length > 0 ? (
        <div className="table-wrap">
          <table className="table stack">
            <thead>
              <tr>
                <th>{t("receipts.date")}</th>
                <th>{t("receipts.goods")}</th>
                <th>{t("receipts.fiscal")}</th>
                <th className="num">{t("dash.cash")}</th>
                <th className="num">{t("dash.card")}</th>
                <th className="num">{t("pos.total")}</th>
              </tr>
            </thead>
            <tbody>
              {receipts.map((r) => (
                <tr key={r.id}>
                  <td data-label={t("receipts.date")}>
                    <span className={r.type === "sale" ? "tag" : "tag warn"}>
                      {r.type === "sale" ? t("receipts.sale") : t("receipts.returnType")}
                    </span>{" "}
                    <span className="nowrap">{formatDateTime(r.createdAt)}</span>
                  </td>
                  <td data-label={t("receipts.goods")}>{r.items.map((i) => `${i.productName} × ${i.qty}`).join(", ")}</td>
                  <td data-label={t("receipts.fiscal")}>{r.hdmFiscal ? `№ ${r.hdmRseq ?? "—"} · ${r.hdmFiscal}` : "—"}</td>
                  <td data-label={t("dash.cash")} className="num">
                    {money(r.cashAmd)}
                  </td>
                  <td data-label={t("dash.card")} className="num">
                    {money(r.cardAmd + r.idramAmd)}
                  </td>
                  <td data-label={t("pos.total")} className="num strong">
                    {money(r.totalAmd)}
                    {r.prepaidAmd ? <div className="muted small">{t("co.paid")}: {money(r.prepaidAmd)}</div> : null}
                    {r.creditAmd ? <div className="muted small">{t("rep.credit")}: {money(r.creditAmd)}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {more ? (
        <p>
          <button type="button" className="btn btn-ghost" disabled={loadingMore} onClick={() => void loadMore()}>
            {t("receipts.more")}
          </button>
        </p>
      ) : null}
    </div>
  );
}
