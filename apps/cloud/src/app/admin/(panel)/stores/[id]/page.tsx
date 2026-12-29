"use client";

import { formatAmdAmount, tillName } from "@marketpro/shared";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { PasswordLink, type PasswordLinkData } from "@/components/PasswordLink";
import { useLocale } from "@/components/LocaleProvider";
import { GoodsUpload } from "@/components/admin/GoodsUpload";
import { PaymentDrawer } from "@/components/admin/PaymentDrawer";
import { PaymentsTable } from "@/components/admin/PaymentsTable";
import { STATE_TAG, daysLeft, isOnline, storeState, useAdminData } from "@/components/admin/useAdminData";
import { formatDate, formatDateTime } from "@/lib/format";
import type { CloudI18nKey } from "@/lib/i18n";

export default function AdminStorePage() {
  const { t, locale } = useLocale();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { stores, payments, plans, offer, error, setError, reload, api } = useAdminData();
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<PasswordLinkData | null>(null);
  const [typedName, setTypedName] = useState("");
  const [limits, setLimits] = useState<{ tills: string; branches: string } | null>(null);

  if (!stores) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;
  const store = stores.find((s) => s.id === id);
  if (!store) return <div className="card empty">{t("admin.storeMissing")}</div>;

  const run = async (url: string, body: unknown) => {
    setBusy(true);
    try {
      await api(url, body);
      await reload();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const act = (body: Record<string, unknown>) => run("/api/admin/stores", { storeId: store.id, ...body });

  const state = storeState(store);
  const sub = store.subscription;
  const plan = plans.find((p) => p.code === sub.planId);
  const left = daysLeft(sub.endsAt);
  const branchName = (branchId: string) => store.branches.find((b) => b.id === branchId)?.name ?? "";
  const history = payments.filter((p) => p.storeId === store.id);

  return (
    <div className="page">
      <Link className="back" href="/admin/stores">
        ← {t("admin.stores")}
      </Link>
      <div className="page-head">
        <div>
          <h1>{store.name}</h1>
          <p className="muted">
            <span className="id-chip">{store.publicId}</span> · {t("admin.since")} {formatDate(store.createdAt)}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setPaying(true)}>
          <Icon name="cash" size={18} /> {t("admin.takePayment")}
        </button>
      </div>
      {error ? <p className="error">{error}</p> : null}

      <div className="grid-2">
        <section className="card">
          <h3>{t("app.billing")}</h3>
          <dl className="facts">
            <dt>{t("billing.state")}</dt>
            <dd>
              <span className={STATE_TAG[state]}>{t(`admin.state.${state}` as CloudI18nKey)}</span>
            </dd>
            <dt>{t("billing.plan")}</dt>
            <dd>{plan ? (locale === "hy" ? plan.nameHy : plan.nameRu) : sub.planId}</dd>
            <dt>{t("billing.until")}</dt>
            <dd>
              {formatDate(sub.endsAt)} · {left > 0 ? `${t("admin.daysLeft")}: ${left}` : t("admin.overdue")}
            </dd>
            <dt>{t("admin.limits")}</dt>
            <dd>
              {t("admin.tills")}: {sub.maxTerminals} · {t("admin.branches")}: {sub.maxBranches}
              {sub.extraTills > 0 ? ` · ${t("admin.extraTills")}: ${sub.extraTills}` : null}
              {sub.customLimits ? <span className="tag"> {t("admin.customLimits")}</span> : null}
            </dd>
          </dl>
          {limits ? (
            <form
              className="limits"
              onSubmit={(e: any) => {
                e.preventDefault();
                void act({ action: "limits", maxTerminals: Number(limits.tills) || null, maxBranches: Number(limits.branches) || null }).then(
                  (ok) => ok && setLimits(null)
                );
              }}
            >
              <label className="field">
                {t("admin.tills")}
                <input type="number" min={1} placeholder={String(plan?.maxTerminals ?? 1)} value={limits.tills} onChange={(e: any) => setLimits({ ...limits, tills: e.target.value })} />
              </label>
              <label className="field">
                {t("admin.branches")}
                <input type="number" min={1} placeholder={String(plan?.maxBranches ?? 1)} value={limits.branches} onChange={(e: any) => setLimits({ ...limits, branches: e.target.value })} />
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t("common.save")}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setLimits(null)}>
                {t("common.cancel")}
              </button>
              <p className="muted small">{t("admin.limitsHint")}</p>
            </form>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setLimits(sub.customLimits ? { tills: String(sub.maxTerminals), branches: String(sub.maxBranches) } : { tills: "", branches: "" })}
            >
              {t("admin.changeLimits")}
            </button>
          )}
        </section>

        <section className="card">
          <h3>{t("admin.owner")}</h3>
          <dl className="facts">
            <dt>{t("admin.name")}</dt>
            <dd>{store.owner?.name ?? "—"}</dd>
            <dt>{t("auth.phone")}</dt>
            <dd>{store.owner?.phone ? <a href={`tel:${store.owner.phone}`}>{store.owner.phone}</a> : "—"}</dd>
            <dt>{t("auth.email")}</dt>
            <dd>{store.owner?.email ? <a href={`mailto:${store.owner.email}`}>{store.owner.email}</a> : "—"}</dd>
            <dt>{t("app.products")}</dt>
            <dd>{store.productCount}</dd>
          </dl>
          {store.owner ? (
            link ? (
              <PasswordLink link={link} />
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() =>
                  void api<PasswordLinkData>("/api/admin/stores", { action: "passwordLink", storeId: store.id }).then(setLink, (err: Error) => setError(err.message))
                }
              >
                {t("password.link")}
              </button>
            )
          ) : null}
        </section>
      </div>

      <section className="card">
        <h3>{t("admin.tills")}</h3>
        <table className="table">
          <tbody>
            {store.terminals.map((till) => (
              <tr key={till.id}>
                <td>
                  <b>{tillName(till.name, locale)}</b> <span className="id-chip">{till.publicId}</span>
                  <div className="muted small">{branchName(till.branchId)}</div>
                </td>
                <td>
                  {!till.bound ? (
                    <span className="muted">{t("admin.tillFree")}</span>
                  ) : isOnline(till.lastSeenAt) ? (
                    <span className="tag ok">{t("admin.online")}</span>
                  ) : (
                    <span className="muted">
                      {t("admin.lastSeen")} {till.lastSeenAt ? formatDateTime(till.lastSeenAt) : "—"}
                    </span>
                  )}
                </td>
                <td className="actions">
                  {till.bound ? (
                    <ConfirmButton
                      className="btn btn-ghost btn-sm"
                      disabled={busy}
                      label={t("admin.unlink")}
                      sure={t("license.unlinkSure")}
                      onConfirm={() => void act({ action: "unlink", terminalId: till.id })}
                    >
                      {t("admin.unlink")}
                    </ConfirmButton>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <GoodsUpload stores={stores} store={store} api={api} onDone={reload} />

      <section>
        <h2>{t("admin.payments")}</h2>
        {history.length > 0 ? (
          <PaymentsTable payments={history} plans={plans} hideStore onChanged={reload} />
        ) : (
          <div className="card empty">{t("admin.noPayments")}</div>
        )}
      </section>

      {store.year ? (
        <section className="card">
          <h3>{t("admin.yearQuit")}</h3>
          <p className="muted">{t("admin.yearQuitHint")}</p>
          <dl className="facts">
            <dt>{t("admin.bill")}</dt>
            <dd>{store.year.billNo}</dd>
            <dt>{t("admin.yearFrom")}</dt>
            <dd>{formatDate(store.year.startsAt)}</dd>
            <dt>{t("admin.yearPaid")}</dt>
            <dd>
              {formatAmdAmount(store.year.paidAmd)} {t("common.amd")}
            </dd>
            <dt>{t("admin.yearUsed")}</dt>
            <dd>
              {store.year.usedMonths} × {formatAmdAmount(store.year.monthlyAmd)} = {formatAmdAmount(store.year.usedAmd)} {t("common.amd")}
            </dd>
            <dt>{t("admin.yearBack")}</dt>
            <dd>
              <b>
                {formatAmdAmount(store.year.refundAmd)} {t("common.amd")}
              </b>
            </dd>
          </dl>
          <ConfirmButton
            className="btn btn-ghost"
            disabled={busy}
            label={t("admin.yearQuitDo")}
            sure={t("admin.yearQuitSure")}
            onConfirm={() => void act({ action: "refundYear", refundAmd: store.year?.refundAmd })}
          >
            {t("admin.yearQuitDo")}
          </ConfirmButton>
        </section>
      ) : null}

      <section className="card">
        <h3>{t("admin.access")}</h3>
        <p className="muted">{t(store.status === "suspended" ? "admin.suspendedHint" : "admin.suspendHint")}</p>
        {store.status === "suspended" ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act({ action: "activate" })}>
            {t("admin.reactivate")}
          </button>
        ) : (
          <ConfirmButton
            className="btn btn-ghost"
            disabled={busy}
            label={t("admin.suspend")}
            sure={t("admin.suspendSure")}
            onConfirm={() => void act({ action: "suspend" })}
          >
            {t("admin.suspend")}
          </ConfirmButton>
        )}
      </section>

      <section className="card">
        <h3>{t("admin.deleteStore")}</h3>
        <p className="muted">{t("admin.deleteHint")}</p>
        <form
          className="wipe"
          onSubmit={(e: any) => {
            e.preventDefault();
            setBusy(true);
            // список не перечитываем: этого магазина в нём уже нет
            void api("/api/admin/stores", { action: "delete", storeId: store.id, name: typedName }).then(
              () => router.replace("/admin/stores"),
              (err: Error) => {
                setError(err.message);
                setBusy(false);
              }
            );
          }}
        >
          <label className="field">
            {t("admin.deleteType")}: {store.name}
            <input value={typedName} autoComplete="off" onChange={(e: any) => setTypedName(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-danger" disabled={busy || typedName.trim() !== store.name.trim()}>
            {t("admin.deleteForever")}
          </button>
        </form>
      </section>

      {paying ? (
        <PaymentDrawer
          store={store}
          plans={plans}
          offer={offer}
          api={api}
          onClose={() => setPaying(false)}
          onSaved={async () => {
            await reload();
            setPaying(false);
          }}
        />
      ) : null}
    </div>
  );
}
