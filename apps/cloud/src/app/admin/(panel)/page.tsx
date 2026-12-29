"use client";

import Link from "next/link";
import { useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { useBackup } from "@/components/admin/BackupCard";
import { PaymentDrawer } from "@/components/admin/PaymentDrawer";
import { PaymentsTable } from "@/components/admin/PaymentsTable";
import { StoresTable } from "@/components/admin/StoresTable";
import { daysLeft, storeState, useAdminData } from "@/components/admin/useAdminData";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminStore } from "@/lib/admin";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useUi } from "@/components/UiProvider";

const SOON_DAYS = 7;

/** Месяц по Еревану: платёж в ночь на первое число относится к новому месяцу. */
const month = (iso: string) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "Asia/Yerevan" }).format(new Date(iso));

export default function AdminOverviewPage() {
  const { t } = useLocale();
  const { contacts } = useUi();
  const { stores, payments, plans, offer, error, reload, api } = useAdminData();
  const [paying, setPaying] = useState<AdminStore | null>(null);
  const backup = useBackup();
  useAutoRefresh(reload, 60_000);

  if (!stores) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  const thisMonth = month(new Date().toISOString());
  const received = payments.reduce(
    (sum, p) => sum + (p.status === "paid" && p.paidAt && month(p.paidAt) === thisMonth ? p.amountAmd : 0) - (p.refundedAt && month(p.refundedAt) === thisMonth ? (p.refundAmd ?? 0) : 0),
    0
  );
  const pending = payments.filter((p) => p.status === "pending");
  const attention = stores
    .filter((s) => s.status === "active" && daysLeft(s.subscription.endsAt) <= SOON_DAYS)
    .sort((a, b) => a.subscription.endsAt.localeCompare(b.subscription.endsAt));

  return (
    <div className="page">
      <h1>{t("admin.overview")}</h1>
      {error ? <p className="error">{error}</p> : null}
      {contacts.phone || contacts.telegram ? null : (
        <p className="banner warn">
          {t("admin.contactsEmpty")} <Link href="/admin/settings">{t("admin.fill")}</Link>
        </p>
      )}
      {backup?.stale ? (
        <p className="banner warn">
          {t(backup.last ? "backup.warnOld" : "backup.none")} <Link href="/admin/settings">{t("app.settings")}</Link>
        </p>
      ) : null}
      <div className="stats">
        <div className="stat main">
          <span>{t("admin.receivedMonth")}</span>
          <b>
            {formatAmdAmount(received)} {t("common.amd")}
          </b>
        </div>
        <Link className="stat" href="/admin/stores">
          <span>{t("admin.stores")}</span>
          <b>{stores.length}</b>
        </Link>
        <Link className="stat" href="/admin/stores">
          <span>{t("admin.paying")}</span>
          <b>{stores.filter((s) => storeState(s) === "active").length}</b>
        </Link>
        <Link className="stat" href="/admin/payments">
          <span>{t("admin.waiting")}</span>
          <b>{pending.length}</b>
        </Link>
      </div>

      {pending.length > 0 ? (
        <section>
          <h2>{t("admin.waitingTitle")}</h2>
          <PaymentsTable payments={pending} plans={plans} onChanged={reload} />
        </section>
      ) : null}
      <section>
        <h2>{t("admin.attention")}</h2>
        {attention.length > 0 ? (
          <StoresTable stores={attention} plans={plans} onPay={setPaying} />
        ) : (
          <div className="card empty">{stores.length > 0 ? t("admin.attentionNone") : t("admin.noStores")}</div>
        )}
      </section>

      {paying ? (
        <PaymentDrawer
          store={paying}
          plans={plans}
          offer={offer}
          api={api}
          onClose={() => setPaying(null)}
          onSaved={async () => {
            await reload();
            setPaying(null);
          }}
        />
      ) : null}
    </div>
  );
}
