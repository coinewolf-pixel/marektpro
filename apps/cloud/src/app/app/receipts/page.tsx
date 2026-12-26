"use client";

import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useEffect, useState } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { BranchFilter, readStoredBranch } from "@/components/BranchFilter";
import { TillFilter, readStoredTill, tillQuery } from "@/components/TillFilter";

interface Receipt {
  id: string;
  type: string;
  totalAmd: number;
  cashAmd: number;
  cardAmd: number;
  idramAmd: number;
  createdAt: string;
  items: Array<{ rpid: number; productName: string; qty: number; adgCode: string }>;
}

export default function ReceiptsPage() {
  const { t } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [branchId, setBranchId] = useState("all");
  const [terminalId, setTerminalId] = useState("all");
  const canReturn = hasPermission(role, "pos_return");

  useEffect(() => {
    setBranchId(readStoredBranch());
    setTerminalId(readStoredTill());
  }, []);

  async function load() {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    const data = (await fetch(`/api/receipts${tillQuery(branchId, terminalId)}`).then((r) => r.json())) as { receipts: Receipt[] };
    setReceipts(data.receipts);
  }

  useEffect(() => {
    void load();
  }, [branchId, terminalId]);
  useAutoRefresh(load);

  async function refund(receipt: Receipt, partial: boolean) {
    const first = receipt.items[0];
    const half = first ? Math.max(0.001, Number((first.qty / 2).toFixed(3))) : 1;
    const items = partial && first ? [{ rpid: first.rpid, quantity: first.qty > 1 ? half : Math.min(1, first.qty) }] : undefined;
    if (partial && first && first.qty <= 1 && receipt.items.length === 1) {
      items![0]!.quantity = first.qty;
    }
    if (partial && first && first.qty > 1) {
      items![0]!.quantity = half;
    }
    await fetch("/api/receipts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiptId: receipt.id, items, method: "proportional" }),
    });
    await load();
  }

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("receipts.journal")}</h1>
      <BranchFilter value={branchId} onChange={setBranchId} />
      <TillFilter value={terminalId} branchId={branchId} onChange={setTerminalId} />
      <table className="table">
        <thead>
          <tr>
            <th>ID</th>
            <th>{t("hero.total")}</th>
            <th>{t("dash.cash")}</th>
            <th>{t("dash.card")}</th>
            <th>{t("dash.idram")}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {receipts.map((r) => (
            <tr key={r.id}>
              <td>
                {r.type === "sale" ? t("receipts.sale") : t("receipts.returnType")} · {r.createdAt.slice(0, 19).replace("T", " ")}
                <div className="muted">
                  {r.items.map((i) => `${i.productName} ${i.adgCode}`).join(", ")}
                </div>
              </td>
              <td>{r.totalAmd}</td>
              <td>{r.cashAmd}</td>
              <td>{r.cardAmd}</td>
              <td>{r.idramAmd}</td>
              <td>
                {canReturn && r.type === "sale" ? (
                  <>
                    <button className="btn btn-ghost" type="button" onClick={() => void refund(r, false)}>
                      {t("receipts.full")}
                    </button>
                    <button className="btn btn-ghost" type="button" onClick={() => void refund(r, true)}>
                      {t("receipts.partial")}
                    </button>
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
