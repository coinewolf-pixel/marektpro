"use client";

import Link from "next/link";
import { useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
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
  const { stores, payments, plans, offer, error, setError, reload, api } = useAdminData();
  const [paying, setPaying] = useState<AdminStore | null>(null);
  const [busy, setBusy] = useState(false);
  useAutoRefresh(reload, 60_000);

  if (!stores) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  const thisMonth = month(new Date().toISOString());
  const received = payments.filter((p) => p.status === "paid" && p.paidAt && month(p.paidAt) === thisMonth).reduce((sum, p) => sum + p.amountAmd, 0);
  const pending = payments.filter((p) => p.status === "pending");
  const attention = stores
    .filter((s) => s.status === "active" && daysLeft(s.subscription.endsAt) <= SOON_DAYS)
    .sort((a, b) => a.subscription.endsAt.localeCompare(b.subscription.endsAt));

  async function act(action: "confirm" | "cancel", billNo: string) {
    setBusy(true);
    try {
      await api("/api/admin/payments", { action, billNo });
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <h1>{t("admin.overview")}</h1>
      {error ? <p className="error">{error}</p> : null}
      {contacts.phone || contacts.telegram ? null : (
        <p className="banner warn">
          {t("admin.contactsEmpty")} <Link href="/admin/settings">{t("admin.fill")}</Link>
        </p>
      )}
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
          <PaymentsTable payments={pending} plans={plans} busy={busy} onAct={(action, billNo) => void act(action, billNo)} />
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
