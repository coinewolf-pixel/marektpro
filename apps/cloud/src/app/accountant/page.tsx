"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { AuthCard } from "@/components/AuthCard";
import { ConfirmButton } from "@/components/ConfirmButton";
import { CopyButton } from "@/components/CopyButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { PeriodPicker } from "@/components/PeriodPicker";
import { ShellFrame } from "@/components/ShellFrame";
import { enterCompany, loadCompanies, type CompanyList } from "@/components/companies";
import { showAccountantId } from "@/lib/accountant-id";
import type { CompanySummary } from "@/lib/accountants";
import type { CloudI18nKey } from "@/lib/i18n";
import { periodOf, type Period, type PeriodId } from "@/lib/period";

const PRESETS: PeriodId[] = ["month", "lastMonth", "quarter", "year"];
const ERRORS: Record<string, CloudI18nKey> = {
  invalid_email: "auth.invalidEmail", invalid_credentials: "auth.error", otp_invalid: "auth.otpInvalid", weak_password: "acc.weak", rate_limited: "auth.rateLimited", mail_unavailable: "mail.unavailable",
};
/** Итоги считаем для нескольких магазинов сразу, но не для всех: их может быть полсотни. */
const AT_ONCE = 3;
/** Магазин открыл доступ, пока страница на экране: он появится сам. */
const REFRESH_MS = 15_000;

export default function AccountantPage() {
  const { t } = useLocale();
  const [list, setList] = useState<CompanyList | null | undefined>(undefined);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setList(await loadCompanies());
      setError("");
    } catch {
      setError(t("error.network"));
    }
  }, [t]);
  useEffect(() => {
    void load();
  }, [load]);
  const entered = Boolean(list);
  useEffect(() => {
    if (!entered) return;
    // нет связи: на экране остаётся прежний список
    const look = () => void (document.visibilityState === "visible" && loadCompanies().then(setList, () => undefined));
    const timer = setInterval(look, REFRESH_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [entered]);
  if (list === undefined) return <main className="auth-shell"><p className={error ? "error" : "muted"}>{error || t("common.loading")}</p></main>;
  return list ? <Companies list={list} reload={load} /> : <Entry onEntered={load} />;
}

function Entry({ onEntered }: { onEntered: () => Promise<void> }) {
  const { t } = useLocale();
  const [step, setStep] = useState<"password" | "email" | "code">("password");
  const [form, setForm] = useState({ email: "", password: "", code: "", name: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // по ссылке из приглашения почта уже известна, пароля ещё нет
  useEffect(() => {
    const email = new URLSearchParams(window.location.hash.slice(1)).get("email");
    if (!email) return;
    setForm((prev) => ({ ...prev, email }));
    setStep("email");
  }, []);

  async function post(path: string, body: object): Promise<boolean> {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/accountant/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (res?.ok) return true;
    const code = ((await res?.json().catch(() => ({}))) as { error?: string } | undefined)?.error ?? "";
    setError(t(ERRORS[code] ?? (res ? "common.error" : "error.network")));
    return false;
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (step === "email") {
      if (await post("code", { email: form.email })) setStep("code");
    } else if (await post(step === "code" ? "password" : "login", form)) await onEntered();
  }
  const go = (next: typeof step) => {
    setError("");
    setStep(next);
  };
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: any) => setForm({ ...form, [key]: e.target.value }) });

  return (
    <AuthCard title={t("acc.title")}>
      <form onSubmit={(e: any) => void submit(e)}>
        <p className="muted">{t(step === "email" ? "acc.codeHint" : step === "code" ? "auth.otpSent" : "acc.hint")}</p>
        {step === "code" ? (
          <>
            <label className="field">
              {t("auth.otp")}
              <input inputMode="numeric" autoComplete="one-time-code" maxLength={12} required autoFocus {...field("code")} />
            </label>
            <label className="field">
              {t("acc.name")}
              <input autoComplete="name" maxLength={80} {...field("name")} />
            </label>
          </>
        ) : (
          <label className="field">
            {t("auth.email")}
            <input type="email" autoComplete="username" required {...field("email")} />
          </label>
        )}
        {step === "email" ? null : (
          <label className="field">
            {t(step === "code" ? "auth.newPassword" : "auth.password")}
            <input type="password" autoComplete={step === "code" ? "new-password" : "current-password"} minLength={step === "code" ? 8 : undefined} required {...field("password")} />
          </label>
        )}
        {error ? <p className="error" role="alert">{error}</p> : null}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {t(step === "email" ? "auth.sendOtp" : "acc.enter")}
        </button>
        {step === "code" ? (
          <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void post("code", { email: form.email })}>
            {t("auth.resendCode")}
          </button>
        ) : null}
        <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => go(step === "password" ? "email" : "password")}>
          {t(step === "password" ? "acc.first" : "acc.back")}
        </button>
      </form>
    </AuthCard>
  );
}

function Companies({ list, reload }: { list: CompanyList; reload: () => Promise<void> }) {
  const { t, locale } = useLocale();
  const { accountant, companies } = list;
  const [preset, setPreset] = useState<PeriodId | null>("month");
  const [period, setPeriod] = useState<Period>(() => periodOf("month"));
  const [sums, setSums] = useState<Record<string, CompanySummary | "error">>({});
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [inside, setInside] = useState(true);
  const [notice, setNotice] = useState("");
  const known = useRef(new Set(companies.map((c) => c.storeId)));
  useEffect(() => {
    const fresh = companies.filter((c) => !known.current.has(c.storeId));
    known.current = new Set(companies.map((c) => c.storeId));
    if (fresh.length > 0) setNotice(t("acc.newShop").replace("{store}", fresh.map((c) => c.name).join(", ")));
  }, [companies, t]);
  const valid = Boolean(period.from && period.to && period.from <= period.to);
  const query = `from=${period.from}&to=${period.to}`;
  const ids = companies.filter((c) => !c.suspended).map((c) => c.storeId).join(",");

  // в самой программе предлагать её незачем, на телефоне её не поставить
  useEffect(() => setInside(/MarketProAccountant|Android|iPhone|iPad/.test(navigator.userAgent)), []);
  useEffect(() => {
    if (!valid) return;
    let live = true;
    setSums({});
    const queue = ids ? ids.split(",") : [];
    const next = async (): Promise<void> => {
      const storeId = queue.shift();
      if (!storeId || !live) return;
      const res = await fetch(`/api/accountant/summary?storeId=${storeId}&${query}`).catch(() => null);
      const row = res?.ok ? ((await res.json()) as CompanySummary) : ("error" as const);
      if (live) setSums((prev) => ({ ...prev, [storeId]: row }));
      return next();
    };
    for (let i = 0; i < AT_ONCE; i++) void next();
    return () => {
      live = false;
    };
  }, [ids, query, valid]);

  const money = (n: number) => `${formatAmdAmount(n).replace("-", "−")} ${t("common.amd")}`;
  const needle = q.trim().toLowerCase();
  const shown = companies.filter((c) => `${c.name} ${c.tin}`.toLowerCase().includes(needle));
  const ready = companies.flatMap((c) => (typeof sums[c.storeId] === "object" ? [sums[c.storeId] as CompanySummary] : []));
  const total = (key: "netAmd" | "profitAmd" | "debtAmd") => money(ready.reduce((sum, row) => sum + row[key], 0));

  async function open(storeId: string, path?: string) {
    setBusy(storeId);
    setError("");
    if (await enterCompany(storeId, path)) return;
    setBusy("");
    setError(t("common.error"));
    await reload();
  }
  async function leave(storeId: string) {
    await fetch(`/api/accountant?storeId=${encodeURIComponent(storeId)}`, { method: "DELETE" }).catch(() => null);
    await reload();
  }
  async function logout() {
    await fetch("/api/accountant/logout", { method: "POST" }).catch(() => null);
    await reload();
  }

  return (
    <ShellFrame links={[{ href: "/accountant", label: t("acc.companies"), icon: "stock" }]} brand="MarketPro" user={accountant.name} onLogout={() => void logout()}>
      <div className="page">
        <div className="page-head">
          <h1>{t("acc.companies")}</h1>
          <div className="row">
            {inside ? null : (
              <a className="btn btn-ghost" href="/api/desktop/updates/MarketPro-Accountant-Setup.exe">
                {t("acc.program")}
              </a>
            )}
            {companies.length > 0 ? (
              <a className={`btn btn-ghost ${valid ? "" : "disabled"}`} href={valid ? `/api/accountant/export?${query}&locale=${locale}` : undefined} download>
                <Icon name="reports" size={18} /> {t("acc.excel")}
              </a>
            ) : null}
          </div>
        </div>
        {error ? <p className="error">{error}</p> : null}
        {notice ? <p className="banner" role="status">{notice}</p> : null}
        <div className="card acc-id">
          <div>
            <span className="muted">{t("acc.idTitle")}</span>
            <b>{showAccountantId(accountant.shortId)}</b>
          </div>
          <CopyButton text={accountant.shortId} />
          <p className="muted small">{t("acc.idHint")}</p>
        </div>
        {companies.length === 0 ? (
          <div className="card empty">
            <h2>{t("acc.empty")}</h2>
            <p className="muted">{t("acc.emptyHint")}</p>
          </div>
        ) : (
          <>
            <PeriodPicker presets={PRESETS} preset={preset} period={period} onChange={(next, id) => { setPeriod(next); setPreset(id); }} />
            {valid ? null : <p className="error">{t("rep.badPeriod")}</p>}
            {companies.length > 1 ? (
              <div className="stats">
                <div className="stat main">
                  <span>{t("acc.net")}</span>
                  <b>{total("netAmd")}</b>
                </div>
                <div className="stat">
                  <span>{t("acc.profit")}</span>
                  <b>{total("profitAmd")}</b>
                </div>
                <div className="stat">
                  <span>{t("acc.debt")}</span>
                  <b>{total("debtAmd")}</b>
                </div>
              </div>
            ) : null}
            {companies.length > 5 ? <input className="company-find" type="search" value={q} placeholder={t("acc.find")} aria-label={t("acc.find")} onChange={(e: any) => setQ(e.target.value)} /> : null}
            <div className="table-wrap">
              <table className="table stack companies">
                <thead>
                  <tr>
                    <th>{t("admin.store")}</th>
                    <th className="num">{t("acc.net")}</th>
                    <th className="num">{t("acc.expenses")}</th>
                    <th className="num">{t("acc.profit")}</th>
                    <th className="num">{t("acc.debt")}</th>
                    <th>e-Invoicing</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((company) => {
                    const row = sums[company.storeId];
                    const cell = (value: (sum: CompanySummary) => string) => (row === "error" ? "—" : row ? value(row) : company.suspended ? "" : "…");
                    return (
                      <tr key={company.storeId}>
                        <td>
                          <button type="button" className="link-btn" disabled={Boolean(busy) || company.suspended} onClick={() => void open(company.storeId)}>
                            {company.name}
                          </button>
                          <div className="muted small">{company.tin ? `${t("sup.tin")} ${company.tin}` : null}</div>
                          {company.suspended ? <span className="tag warn">{t("acc.suspended")}</span> : null}
                        </td>
                        <td className="num" data-label={t("acc.net")}>{cell((sum) => money(sum.netAmd))}</td>
                        <td className="num" data-label={t("acc.expenses")}>{cell((sum) => money(sum.expensesAmd))}</td>
                        <td className="num" data-label={t("acc.profit")}>
                          {cell((sum) => money(sum.profitAmd))}
                          {typeof row === "object" && row.noCostAmd > 0 ? <div className="muted small">{t("acc.noCost").replace("{sum}", money(row.noCostAmd))}</div> : null}
                        </td>
                        <td className="num" data-label={t("acc.debt")}>{cell((sum) => money(sum.debtAmd))}</td>
                        <td data-label="e-Invoicing">
                          {typeof row === "object" ? (
                            <button type="button" className={`tag ${row.tax === "on" ? "ok" : "warn"}`} disabled={Boolean(busy)} onClick={() => void open(company.storeId, "/app/suppliers#e-invoicing")}>
                              {t(row.tax === "on" ? "acc.taxOn" : row.tax === "off" ? "acc.taxOff" : "acc.taxProblem")}
                            </button>
                          ) : null}
                        </td>
                        <td className="actions">
                          <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(busy) || company.suspended} onClick={() => void open(company.storeId)}>
                            {t("acc.open")}
                          </button>
                          <ConfirmButton label={t("acc.leave")} sure={t("acc.leaveSure")} disabled={Boolean(busy)} onConfirm={() => void leave(company.storeId)}>
                            <Icon name="trash" />
                          </ConfirmButton>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </ShellFrame>
  );
}
