"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";

interface Dash {
  sales: number;
  cash: number;
  card: number;
  idram: number;
  shift: { id: string } | null;
  lowStock: Array<{ id: string; nameHy: string; nameRu: string; stockQty: number }>;
  lastSyncAt: string | null;
}

export default function DashboardPage() {
  const { t, locale } = useLocale();
  const [data, setData] = useState<Dash | null>(null);

  useEffect(() => {
    void fetch("/api/dashboard")
      .then((r) => r.json())
      .then(setData);
  }, []);

  if (!data) return <p>{t("common.loading")}</p>;

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.dashboard")}</h1>
      <div className="stats">
        <div className="stat">
          {t("dash.todaySales")}
          <b>
            {data.sales} {t("common.amd")}
          </b>
        </div>
        <div className="stat">
          {t("dash.cash")}
          <b>{data.cash}</b>
        </div>
        <div className="stat">
          {t("dash.card")}
          <b>{data.card}</b>
        </div>
        <div className="stat">
          {t("dash.idram")}
          <b>{data.idram}</b>
        </div>
      </div>
      <div className="grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h3>{t("dash.shift")}</h3>
          <p>{data.shift ? t("dash.shiftOpen") : t("dash.shiftClosed")}</p>
        </div>
        <div className="card">
          <h3>{t("dash.sync")}</h3>
          <p>{data.lastSyncAt ?? t("dash.syncOk")}</p>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h3>{t("dash.lowStock")}</h3>
        {data.lowStock.length === 0 ? (
          <p>{t("dash.noAlerts")}</p>
        ) : (
          <ul>
            {data.lowStock.map((p) => (
              <li key={p.id}>
                {locale === "hy" ? p.nameHy : p.nameRu} · {p.stockQty}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
