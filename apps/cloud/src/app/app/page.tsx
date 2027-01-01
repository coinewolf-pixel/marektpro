"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { hasPermission, formatAmdAmount, type Role, tillName } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { BranchFilter, readStoredBranch } from "@/components/BranchFilter";
import { TillFilter, readStoredTill, tillQuery } from "@/components/TillFilter";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { DownloadTill } from "@/components/DownloadTill";
import { unitLabel } from "@/lib/units";
import { Icon } from "@/components/Icon";
import { formatDateTime } from "@/lib/format";

interface Dash {
  sales: number;
  cash: number;
  card: number;
  idram: number;
  shift: { id: string } | null;
  /** Товаров, срок которых заканчивается за неделю или уже прошёл. */
  expiring: number;
  lowStock: Array<{ id: string; nameHy: string; nameRu: string; stockQty: number; unit: string }>;
  lastSyncAt: string | null;
  store?: { publicId: string; name: string } | null;
}

interface Till {
  terminalId: string;
  name: string;
  shiftOpen: boolean;
}

const LOW_STOCK_SHOWN = 12;

export default function DashboardPage() {
  const { t, locale } = useLocale();
  const [data, setData] = useState<Dash | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [tills, setTills] = useState<Till[] | null>(null);
  const [branchId, setBranchId] = useState("all");
  const [terminalId, setTerminalId] = useState("all");

  useEffect(() => {
    setBranchId(readStoredBranch());
    setTerminalId(readStoredTill());
    void fetch("/api/auth/me")
      .then((r) => r.json())
      .then((me: { user?: { role: Role } }) => setRole(me.user?.role ?? null));
  }, []);
  const canSell = role ? hasPermission(role, "pos") : false;
  const canStock = role ? hasPermission(role, "stock") : false;

  const load = useCallback(async () => {
    const res = await fetch(`/api/dashboard${tillQuery(branchId, terminalId)}`);
    if (res.ok) setData(await res.json());
    if (canSell) {
      const live = await fetch("/api/pos?tills=1");
      if (live.ok) setTills(((await live.json()) as { tills: Till[] }).tills);
    }
  }, [branchId, terminalId, canSell]);

  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  if (!data) return <p className="muted">{t("common.loading")}</p>;
  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{data.store?.name || t("app.dashboard")}</h1>
          {data.store?.publicId ? (
            <p className="muted">
              {t("ids.store")}: <span className="id-chip">{data.store.publicId}</span>
            </p>
          ) : null}
        </div>
        <div className="filters">
          <BranchFilter value={branchId} onChange={setBranchId} />
          <TillFilter value={terminalId} branchId={branchId} onChange={setTerminalId} />
        </div>
      </div>

      <div className="stats">
        <div className="stat main">
          <span>{t("dash.todaySales")}</span>
          <b>{money(data.sales)}</b>
        </div>
        <div className="stat">
          <span>
            <Icon name="cash" /> {t("dash.cash")}
          </span>
          <b>{money(data.cash)}</b>
        </div>
        <div className="stat">
          <span>
            <Icon name="card" /> {t("dash.card")}
          </span>
          <b>{money(data.card)}</b>
        </div>
        {data.idram > 0 ? (
          <div className="stat">
            <span>{t("dash.idram")}</span>
            <b>{money(data.idram)}</b>
          </div>
        ) : null}
      </div>

      <div className="grid-2">
        <section className="card">
          <h2>{t("dash.tills")}</h2>
          {tills === null ? (
            <p>
              {t("dash.shift")}: {data.shift ? t("dash.shiftOpen") : t("dash.shiftClosed")}
            </p>
          ) : tills.length === 0 ? (
            <>
              <p className="row">
                <i className="dot bad" /> {t("dash.tillsNone")}
              </p>
              <p className="muted">{t("pos.tillOfflineHelp")}</p>
              <DownloadTill className="btn btn-ghost" />
            </>
          ) : (
            <ul className="list">
              {tills.map((till) => (
                <li key={till.terminalId}>
                  <span className="row">
                    <i className={till.shiftOpen ? "dot ok" : "dot warn"} /> {tillName(till.name, locale)}
                  </span>
                  <span className="muted">
                    {t("dash.shift")}: {till.shiftOpen ? t("dash.shiftOpen") : t("dash.shiftClosed")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            {t("dash.lastSync")}: {data.lastSyncAt ? formatDateTime(data.lastSyncAt) : "—"}
          </p>
          {canSell && tills?.length ? (
            <Link className="btn btn-primary" href="/app/pos">
              {t("dash.openPos")}
            </Link>
          ) : null}
        </section>

        <section className="card">
          <h2>{t("dash.lowStock")}</h2>
          {data.lowStock.length === 0 ? (
            <p className="muted">{t("dash.noAlerts")}</p>
          ) : (
            <ul className="list">
              {data.lowStock.slice(0, LOW_STOCK_SHOWN).map((p) => (
                <li key={p.id}>
                  <span>{(locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy}</span>
                  <span className={p.stockQty <= 0 ? "tag bad" : "tag warn"}>
                    {p.stockQty} {unitLabel(p.unit, t)}
                  </span>
                </li>
              ))}
              {data.lowStock.length > LOW_STOCK_SHOWN ? <li className="muted">+{data.lowStock.length - LOW_STOCK_SHOWN}</li> : null}
            </ul>
          )}
          {canStock ? (
            <p className="dash-links">
              <Link className="btn btn-ghost btn-sm" href="/app/stock#order">
                {t("ord.title")}
              </Link>
              {data.expiring > 0 ? (
                <Link className="btn btn-ghost btn-sm" href="/app/stock#expiry">
                  {t("exp.soon")}: {data.expiring}
                </Link>
              ) : null}
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
