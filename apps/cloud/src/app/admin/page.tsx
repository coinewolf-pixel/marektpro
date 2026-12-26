"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";

interface StoreRow {
  store: { id: string; publicId: string; name: string; status: string };
  subscription: { planId: string; status: string; seatLimit: number; maxBranches: number | null; maxTerminals: number | null } | null;
  branches: Array<{ id: string; publicId: string; name: string }>;
  terminals: Array<{ id: string; publicId: string; deviceId: string | null }>;
}

export default function AdminHomePage() {
  const { t } = useLocale();
  const router = useRouter();
  const [stores, setStores] = useState<StoreRow[]>([]);
  const [plans, setPlans] = useState<Array<{ code: string; nameRu: string; priceAmd: number; maxBranches: number; maxTerminals: number; isActive: boolean }>>([]);
  const [planForm, setPlanForm] = useState({ code: "", nameHy: "", nameRu: "", priceAmd: 3000, maxBranches: 1, maxTerminals: 1 });

  async function load() {
    const res = await fetch("/api/admin/stores");
    if (!res.ok) {
      router.replace("/admin/login");
      return;
    }
    const data = (await res.json()) as { stores: StoreRow[] };
    setStores(data.stores);
    const planData = (await fetch("/api/admin/plans").then((r) => r.json())) as { plans: typeof plans };
    setPlans(planData.plans ?? []);
  }

  useEffect(() => {
    void load();
  }, []);

  async function act(storeId: string, body: Record<string, unknown>) {
    await fetch("/api/admin/stores", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ storeId, ...body }),
    });
    await load();
  }

  return (
    <div className="wrap" style={{ padding: "32px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
        <h1 style={{ fontSize: 32 }}>{t("admin.title")}</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <Link className="btn btn-ghost" href="/admin/catalog">
            {t("admin.catalog")}
          </Link>
          <LanguageSwitcher />
        </div>
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <h3>{t("admin.plans")}</h3>
        <table className="table">
          <thead>
            <tr>
              <th>{t("admin.planCode")}</th>
              <th>{t("admin.price")}</th>
              <th>{t("admin.maxBranches")}</th>
              <th>{t("admin.maxTerminals")}</th>
              <th>{t("admin.active")}</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => (
              <tr key={plan.code}>
                <td>{plan.code}</td>
                <td>{plan.priceAmd}</td>
                <td>{plan.maxBranches}</td>
                <td>{plan.maxTerminals}</td>
                <td>{plan.isActive ? t("billing.active") : t("admin.disabled")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <form
          className="grid-2"
          onSubmit={(e) => {
            e.preventDefault();
            void fetch("/api/admin/plans", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(planForm),
            }).then(() => load());
          }}
        >
          <input placeholder={t("admin.planCode")} value={planForm.code} onChange={(e: { target: HTMLInputElement }) => setPlanForm({ ...planForm, code: e.target.value })} />
          <input placeholder={t("products.nameHy")} value={planForm.nameHy} onChange={(e: { target: HTMLInputElement }) => setPlanForm({ ...planForm, nameHy: e.target.value })} />
          <input placeholder={t("products.nameRu")} value={planForm.nameRu} onChange={(e: { target: HTMLInputElement }) => setPlanForm({ ...planForm, nameRu: e.target.value })} />
          <input type="number" value={planForm.priceAmd} onChange={(e: { target: HTMLInputElement }) => setPlanForm({ ...planForm, priceAmd: Number(e.target.value) })} />
          <input type="number" value={planForm.maxBranches} onChange={(e: { target: HTMLInputElement }) => setPlanForm({ ...planForm, maxBranches: Number(e.target.value) })} />
          <input type="number" value={planForm.maxTerminals} onChange={(e: { target: HTMLInputElement }) => setPlanForm({ ...planForm, maxTerminals: Number(e.target.value) })} />
          <button className="btn btn-primary" type="submit">
            {t("common.save")}
          </button>
        </form>
      </div>
      {stores.map((row) => (
        <div className="card" key={row.store.id} style={{ marginBottom: 12 }}>
          <h3>
            {row.store.publicId} · {row.store.name}
          </h3>
          <p className="muted">
            {row.subscription?.planId} · {row.subscription?.status} · {t("admin.maxTerminals")}: {row.subscription?.maxTerminals ?? row.subscription?.seatLimit}
          </p>
          <p>
            {t("admin.branches")}: {row.branches.map((b) => b.publicId).join(", ")}
          </p>
          <p>
            {t("admin.tills")}: {row.terminals.map((till) => `${till.publicId}${till.deviceId ? " ●" : ""}`).join(", ")}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-ghost" type="button" onClick={() => void act(row.store.id, { extendDays: 30 })}>
              {t("admin.extend")}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => void act(row.store.id, { planId: "pro", maxTerminals: 3, maxBranches: 1 })}>
              Pro
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => void act(row.store.id, { status: row.store.status === "suspended" ? "active" : "suspended" })}>
              {row.store.status === "suspended" ? t("admin.reactivate") : t("admin.suspend")}
            </button>
            {row.terminals[0] ? (
              <button className="btn btn-ghost" type="button" onClick={() => void act(row.store.id, { action: "unlink", terminalId: row.terminals[0]!.id })}>
                {t("admin.unlink")}
              </button>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
