"use client";

import Link from "next/link";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminStore } from "@/lib/admin";
import { formatDate } from "@/lib/format";
import type { CloudI18nKey } from "@/lib/i18n";
import { STATE_TAG, daysLeft, isOnline, storeState, type AdminPlan } from "./useAdminData";

export function StoresTable({ stores, plans, onPay }: { stores: AdminStore[]; plans: AdminPlan[]; onPay: (store: AdminStore) => void }) {
  const { t, locale } = useLocale();
  return (
    <div className="table-wrap">
      <table className="table stack">
        <thead>
          <tr>
            <th>{t("admin.store")}</th>
            <th>{t("admin.owner")}</th>
            <th>{t("billing.state")}</th>
            <th>{t("billing.until")}</th>
            <th>{t("admin.tills")}</th>
            <th className="num">{t("app.products")}</th>
            <th aria-label={t("admin.actions")} />
          </tr>
        </thead>
        <tbody>
          {stores.map((store) => {
            const state = storeState(store);
            const left = daysLeft(store.subscription.endsAt);
            const plan = plans.find((p) => p.code === store.subscription.planId);
            const bound = store.terminals.filter((x) => x.bound);
            return (
              <tr key={store.id}>
                <td>
                  <Link href={`/admin/stores/${store.id}`}>{store.name}</Link>
                  <div className="muted small">{store.publicId}</div>
                </td>
                <td data-label={t("admin.owner")}>
                  <div>
                    {store.owner?.name ?? "—"}
                    <div className="muted small">{store.owner?.phone ?? store.owner?.email ?? ""}</div>
                  </div>
                </td>
                <td data-label={t("billing.state")}>
                  <div>
                    <span className={STATE_TAG[state]}>{t(`admin.state.${state}` as CloudI18nKey)}</span>
                    <div className="muted small">{plan ? (locale === "hy" ? plan.nameHy : plan.nameRu) : store.subscription.planId}</div>
                  </div>
                </td>
                <td data-label={t("billing.until")}>
                  <div>
                    {formatDate(store.subscription.endsAt)}
                    <div className={left <= 3 ? "small warn-text" : "muted small"}>
                      {left > 0 ? `${t("admin.daysLeft")}: ${left}` : t("admin.overdue")}
                    </div>
                  </div>
                </td>
                <td data-label={t("admin.tills")}>
                  <div>
                    {bound.length} / {store.subscription.maxTerminals}
                    <div className="muted small">
                      {t("admin.online")}: {bound.filter((x) => isOnline(x.lastSeenAt)).length}
                    </div>
                  </div>
                </td>
                <td data-label={t("app.products")} className="num">
                  {store.productCount}
                </td>
                <td className="actions">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPay(store)}>
                    {t("admin.takePayment")}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
