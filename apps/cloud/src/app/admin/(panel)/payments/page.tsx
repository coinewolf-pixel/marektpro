"use client";

import { useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { PaymentsTable } from "@/components/admin/PaymentsTable";
import { StatementCard } from "@/components/admin/StatementCard";
import { useAdminData } from "@/components/admin/useAdminData";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminPayment } from "@/lib/admin";
import type { CloudI18nKey } from "@/lib/i18n";

const FILTERS: Array<"all" | AdminPayment["status"]> = ["all", "pending", "paid", "cancelled"];

export default function AdminPaymentsPage() {
  const { t } = useLocale();
  const { stores, payments, plans, error, reload } = useAdminData();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");

  if (!stores) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  const of = (id: (typeof FILTERS)[number]) => (id === "all" ? payments : payments.filter((p) => p.status === id));
  const shown = of(filter);

  return (
    <div className="page">
      <h1>{t("admin.payments")}</h1>
      <p className="muted">{t("admin.paymentsHint")}</p>
      {error ? <p className="error">{error}</p> : null}
      <StatementCard onChanged={reload} />
      <div className="segmented wide" role="tablist">
        {FILTERS.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>
            {t((id === "all" ? "admin.filter.all" : `billing.invoice.${id}`) as CloudI18nKey)} {of(id).length}
          </button>
        ))}
      </div>
      {shown.length > 0 ? (
        <>
          <PaymentsTable payments={shown} plans={plans} onChanged={reload} />
          <p className="sum-line">
            {t("admin.sum")}:{" "}
            <b>
              {formatAmdAmount(shown.reduce((sum, p) => sum + p.amountAmd, 0))} {t("common.amd")}
            </b>
          </p>
        </>
      ) : (
        <div className="card empty">{t("admin.noPayments")}</div>
      )}
    </div>
  );
}
