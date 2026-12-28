"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { PaymentDrawer } from "@/components/admin/PaymentDrawer";
import { StoresTable } from "@/components/admin/StoresTable";
import { storeState, useAdminData, type StoreState } from "@/components/admin/useAdminData";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminStore } from "@/lib/admin";
import type { CloudI18nKey } from "@/lib/i18n";

const FILTERS: Array<{ id: string; states: StoreState[] | null }> = [
  { id: "all", states: null },
  { id: "active", states: ["active"] },
  { id: "trial", states: ["trial"] },
  { id: "overdue", states: ["grace", "expired"] },
  { id: "suspended", states: ["suspended"] },
];

export default function AdminStoresPage() {
  const { t } = useLocale();
  const { stores, plans, offer, error, reload, api } = useAdminData();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [paying, setPaying] = useState<AdminStore | null>(null);

  if (!stores) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  const match = (states: StoreState[] | null) => stores.filter((s) => !states || states.includes(storeState(s)));
  const needle = q.trim().toLowerCase();
  const shown = match(FILTERS.find((f) => f.id === filter)!.states).filter((s) =>
    `${s.name} ${s.publicId} ${s.owner?.name ?? ""} ${s.owner?.email ?? ""} ${s.owner?.phone ?? ""}`.toLowerCase().includes(needle)
  );

  return (
    <div className="page">
      <h1>
        {t("admin.stores")} <span className="count">{stores.length}</span>
      </h1>
      <p className="muted">{t("admin.storesHint")}</p>
      <div className="segmented wide" role="tablist">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? "active" : ""} onClick={() => setFilter(f.id)}>
            {t(`admin.filter.${f.id}` as CloudI18nKey)} {match(f.states).length}
          </button>
        ))}
      </div>
      <label className="search-box">
        <Icon name="search" />
        <input placeholder={t("admin.searchStore")} aria-label={t("admin.searchStore")} value={q} onChange={(e: any) => setQ(e.target.value)} />
      </label>
      {shown.length > 0 ? (
        <StoresTable stores={shown} plans={plans} onPay={setPaying} />
      ) : (
        <div className="card empty">{stores.length > 0 ? t("products.notFound") : t("admin.noStores")}</div>
      )}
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
