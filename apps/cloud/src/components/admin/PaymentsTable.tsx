"use client";

import Link from "next/link";
import { formatAmdAmount } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminPayment } from "@/lib/admin";
import { termLabel } from "@/lib/billing";
import { formatDate } from "@/lib/format";
import type { CloudI18nKey } from "@/lib/i18n";
import type { AdminPlan } from "./useAdminData";

export function PaymentsTable({ payments, plans, hideStore, busy, onAct }: {
  payments: AdminPayment[];
  plans: AdminPlan[];
  hideStore?: boolean;
  busy: boolean;
  onAct: (action: "confirm" | "cancel", billNo: string) => void;
}) {
  const { t, locale } = useLocale();
  const planName = (code: string) => {
    const plan = plans.find((p) => p.code === code);
    return plan ? (locale === "hy" ? plan.nameHy : plan.nameRu) : code;
  };
  return (
    <div className="table-wrap">
      <table className="table stack">
        <thead>
          <tr>
            <th>{hideStore ? t("admin.bill") : t("admin.store")}</th>
            <th>{t("billing.date")}</th>
            <th>{t("billing.plan")}</th>
            <th>{t("admin.method")}</th>
            <th className="num">{t("admin.amount")}</th>
            <th>{t("billing.state")}</th>
            <th aria-label={t("admin.actions")} />
          </tr>
        </thead>
        <tbody>
          {payments.map((row) => (
            <tr key={row.billNo}>
              <td>
                {hideStore ? <b>{row.billNo}</b> : <Link href={`/admin/stores/${row.storeId}`}>{row.storeName}</Link>}
                {hideStore ? null : <div className="muted small">{row.billNo}</div>}
              </td>
              <td data-label={t("billing.date")}>{formatDate(row.paidAt ?? row.createdAt)}</td>
              <td data-label={t("billing.plan")}>
                {planName(row.planId)}, {termLabel(row.months, t)}
              </td>
              <td data-label={t("admin.method")}>{t(`admin.method.${row.method}` as CloudI18nKey) || row.method}</td>
              <td data-label={t("admin.amount")} className="num strong">
                {formatAmdAmount(row.amountAmd)} {t("common.amd")}
              </td>
              <td data-label={t("billing.state")}>
                <span className={row.status === "paid" ? "tag ok" : row.status === "pending" ? "tag warn" : "tag"}>
                  {t(`billing.invoice.${row.status}` as CloudI18nKey)}
                </span>
              </td>
              <td className="actions">
                {row.status === "pending" ? (
                  <>
                    <ConfirmButton
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      label={t("admin.moneyCame")}
                      sure={t("admin.moneyCameSure")}
                      onConfirm={() => onAct("confirm", row.billNo)}
                    >
                      {t("admin.moneyCame")}
                    </ConfirmButton>
                    <ConfirmButton
                      className="btn btn-ghost btn-sm"
                      disabled={busy}
                      label={t("common.cancel")}
                      sure={t("admin.cancelSure")}
                      onConfirm={() => onAct("cancel", row.billNo)}
                    >
                      {t("common.cancel")}
                    </ConfirmButton>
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
