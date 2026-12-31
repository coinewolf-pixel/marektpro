"use client";

import { useState } from "react";
import Link from "next/link";
import { formatAmdAmount } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminPayment } from "@/lib/admin";
import { termLabel } from "@/lib/billing";
import { formatDate, formatDateTime } from "@/lib/format";
import type { CloudI18nKey } from "@/lib/i18n";
import { useAdminApi, type AdminPlan } from "./useAdminData";

/** Дошло ли до магазина письмо о заказе или об оплате. */
function LetterLine({ letter }: { letter: AdminPayment["letter"] }) {
  const { t } = useLocale();
  if (!letter) return null;
  const why = letter.error ? t(`admin.err.${letter.error}` as CloudI18nKey) : "";
  if (letter.sentAt) return <div className="muted small">{t("admin.letterSent").replace("{date}", formatDateTime(letter.sentAt))}</div>;
  return (
    <div className={letter.waits ? "muted small" : "error small"} title={why}>
      {t(letter.waits ? "admin.letterWaits" : "admin.letterFailed")}
      {letter.waits || !why ? "" : `: ${why}`}
    </div>
  );
}

/** Счета магазинов: подтвердить оплату, отправить счёт на почту или отменить. */
export function PaymentsTable({ payments, plans, hideStore, onChanged }: {
  payments: AdminPayment[];
  plans: AdminPlan[];
  hideStore?: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const { t, locale } = useLocale();
  const api = useAdminApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function act(action: "confirm" | "cancel" | "send", billNo: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { sentTo } = await api<{ sentTo?: string }>("/api/admin/payments", { action, billNo });
      if (sentTo) setNotice(t("admin.invoiceSent").replace("{email}", sentTo));
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const planName = (code: string) => {
    const plan = plans.find((p) => p.code === code);
    return plan ? (locale === "hy" ? plan.nameHy : plan.nameRu) : code;
  };
  return (
    <>
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="banner">{notice}</p> : null}
      <div className="table-wrap">
      <table className="table stack">
        <thead>
          <tr>
            <th>{hideStore ? t("admin.bill") : t("admin.store")}</th>
            <th>{t("billing.date")}</th>
            <th>{t("billing.plan")}</th>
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
                <div>
                  {planName(row.planId)}, {termLabel(row.months, t)}
                  <div className="muted small">{t(`admin.method.${row.method}` as CloudI18nKey) || row.method}</div>
                </div>
              </td>
              <td data-label={t("admin.amount")} className="num strong">
                {formatAmdAmount(row.amountAmd)} {t("common.amd")}
                {row.refundedAt ? (
                  <div className="muted small">
                    {t("admin.refunded")} {formatAmdAmount(row.refundAmd ?? 0)} {t("common.amd")}, {formatDate(row.refundedAt)}
                  </div>
                ) : null}
              </td>
              <td data-label={t("billing.state")}>
                <span className={row.status === "paid" ? "tag ok" : row.status === "pending" ? "tag warn" : "tag"}>
                  {t(`billing.invoice.${row.status}` as CloudI18nKey)}
                </span>
                <LetterLine letter={row.status === "cancelled" ? null : row.letter} />
              </td>
              <td className="actions">
                {row.status === "pending" ? (
                  <>
                    <ConfirmButton
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      label={t("admin.moneyCame")}
                      sure={t("admin.moneyCameSure")}
                      onConfirm={() => void act("confirm", row.billNo)}
                    >
                      {t("admin.moneyCame")}
                    </ConfirmButton>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act("send", row.billNo)}>
                      {t("admin.sendInvoice")}
                    </button>
                    <ConfirmButton
                      className="btn btn-ghost btn-sm"
                      disabled={busy}
                      label={t("common.cancel")}
                      sure={t("admin.cancelSure")}
                      onConfirm={() => void act("cancel", row.billNo)}
                    >
                      {t("common.cancel")}
                    </ConfirmButton>
                  </>
                ) : row.status === "paid" && row.method !== "free" ? (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act("send", row.billNo)}>
                    {t("admin.sendInvoice")}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}
