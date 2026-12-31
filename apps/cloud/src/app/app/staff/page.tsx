"use client";

import { tillName } from "@marketpro/shared";
import { FormEvent, useEffect, useState } from "react";
import type { Role } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { PasswordLink, type PasswordLinkData } from "@/components/PasswordLink";
import { useLocale } from "@/components/LocaleProvider";
import { readAccountantId, showAccountantId } from "@/lib/accountant-id";
import type { FoundAccountant, StoreAccountant } from "@/lib/accountants";
import type { CloudI18nKey } from "@/lib/i18n";

interface Staff {
  id: string;
  name: string;
  role: Role;
  phone: string | null;
  email: string | null;
}

const ROLES: Record<Role, { label: CloudI18nKey; sees: CloudI18nKey }> = {
  owner: { label: "staff.owner", sees: "staff.seesOwner" },
  manager: { label: "staff.manager", sees: "staff.seesManager" },
  cashier: { label: "staff.cashier", sees: "staff.seesCashier" },
  warehouse: { label: "staff.warehouse", sees: "staff.seesWarehouse" },
  accountant: { label: "staff.accountant", sees: "staff.seesAccountant" },
};

const ERRORS: Record<string, CloudI18nKey> = {
  email_taken: "auth.emailTaken",
  invalid_email: "auth.invalidEmail",
  phone_taken: "staff.phoneTaken",
  invalid_pin: "staff.invalidPin",
  terminal_required: "staff.noTill",
  forbidden: "error.forbidden",
  accountant_id_wrong: "acc.idWrong",
  accountant_id_unknown: "acc.idUnknown",
};

const EMPTY = { name: "", phone: "", email: "", password: "", pin: "", role: "cashier" as Role, branchId: "", terminalId: "" };

const digits = (value: string) => value.replace(/\D/g, "").slice(0, 8);

export default function StaffPage() {
  const { t, locale } = useLocale();
  const [me, setMe] = useState<{ id: string; role: Role } | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [pinDraft, setPinDraft] = useState<Record<string, string>>({});
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [tills, setTills] = useState<Array<{ id: string; name: string; branchId: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [link, setLink] = useState<{ name: string; data: PasswordLinkData } | null>(null);
  const [notice, setNotice] = useState("");
  const [accountants, setAccountants] = useState<StoreAccountant[]>([]);
  /** Бухгалтер, найденный по ID: владелец сначала видит, кому открывает магазин. */
  const [found, setFound] = useState<(FoundAccountant & { id: string }) | null>(null);

  async function load() {
    const res = await fetch("/api/staff");
    if (!res.ok) return setError(t("error.forbidden"));
    setStaff(((await res.json()) as { staff: Staff[] }).staff);
  }

  useEffect(() => {
    void load();
    void fetch("/api/auth/me")
      .then((r) => r.json())
      .then((data: { user?: { id: string; role: Role } }) => setMe(data.user ?? null));
    void fetch("/api/branches")
      .then((r) => r.json())
      .then((chain: { branches?: typeof branches; terminals?: typeof tills }) => {
        setBranches(chain.branches ?? []);
        setTills(chain.terminals ?? []);
      });
  }, []);

  /** Возвращает true, когда сервер принял изменение; отказ всегда виден на экране. */
  async function send(method: string, body: unknown, done = "", url = "/api/staff"): Promise<boolean> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(t(ERRORS[data.error ?? ""] ?? "common.error"));
        return false;
      }
      setNotice(done);
      // список обновится сам: форма не ждёт его, иначе стёрлось бы уже набранное имя следующего сотрудника
      void load();
      return true;
    } catch {
      setError(t("error.network"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function newLink(person: Staff) {
    const res = await fetch("/api/staff", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: person.id, passwordLink: true }) }).catch(() => null);
    setNotice("");
    setError(res?.ok ? "" : t(res ? "common.error" : "error.network"));
    setLink(res?.ok ? { name: person.name, data: (await res.json()) as PasswordLinkData } : null);
  }

  async function loadAccountants() {
    const res = await fetch("/api/staff/accountants").catch(() => null);
    if (res?.ok) setAccountants(((await res.json()) as { accountants: StoreAccountant[] }).accountants);
  }
  useEffect(() => {
    if (me?.role === "owner") void loadAccountants();
  }, [me?.role]);

  async function askAccountants<T>(query: string, body?: object): Promise<T | null> {
    setBusy(true);
    setError("");
    setNotice("");
    const res = await fetch(`/api/staff/accountants${query}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined).catch(() => null);
    const data = (await res?.json().catch(() => null)) as (T & { error?: string; messageHy?: string; messageRu?: string }) | null;
    setBusy(false);
    if (res?.ok && data) return data;
    setError((locale === "hy" ? data?.messageHy : data?.messageRu) || t(ERRORS[data?.error ?? ""] ?? (res ? "common.error" : "error.network")));
    return null;
  }

  async function giveAccess() {
    const who = form.email.trim();
    if (!who.includes("@")) {
      const id = readAccountantId(who);
      if (!id) return setError(t("acc.idWrong"));
      const person = await askAccountants<FoundAccountant>(`?id=${id}`);
      if (person) setFound({ ...person, id });
      return;
    }
    const given = await askAccountants<{ mailed: boolean }>("", { email: who });
    if (given) await accessGiven(t(given.mailed ? "acc.given" : "acc.givenNoMail").replace("{email}", who));
  }

  async function giveFound() {
    if (found && (await askAccountants("", { id: found.id }))) await accessGiven(t("acc.idGiven").replace("{name}", found.name));
  }

  async function accessGiven(text: string) {
    setNotice(text);
    setFound(null);
    setForm(EMPTY);
    await loadAccountants();
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (form.role === "accountant") return giveAccess();
    if (await send("POST", form, t("staff.added"))) setForm(EMPTY);
  }

  const set = (patch: Partial<typeof EMPTY>) => setForm({ ...form, ...patch });
  const text = (key: "name" | "phone" | "email" | "password") => ({
    value: form[key],
    onChange: (e: any) => set({ [key]: (e.target as HTMLInputElement).value }),
  });
  const givable: Role[] = me?.role === "owner" ? ["cashier", "warehouse", "accountant", "manager"] : ["cashier", "warehouse"];
  const canChange = (s: Staff) => s.role !== "owner" && s.id !== me?.id && (me?.role === "owner" || (s.role !== "manager" && s.role !== "accountant"));
  // PIN нужен только кассе, бухгалтер на ней не работает
  const canPin = (s: Staff) => s.role !== "accountant" && (me?.role === "owner" || s.id === me?.id || canChange(s));

  return (
    <div className="page">
      <h1>{t("app.staff")}</h1>
      {error ? <p className="banner error">{error}</p> : null}
      {notice ? <p className="banner">{notice}</p> : null}
      {link ? (
        <div className="card">
          <b>
            {t("password.link")}: {link.name}
          </b>
          <PasswordLink link={link.data} />
        </div>
      ) : null}

      <div className="table-wrap">
        <table className="table stack">
          <thead>
            <tr>
              <th>{t("staff.name")}</th>
              <th>{t("staff.role")}</th>
              <th>{t("staff.pin")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {staff.map((s) => (
              <tr key={s.id}>
                <td>
                  <b>{s.name}</b>
                  <div className="muted small">{[s.phone, s.email].filter(Boolean).join(" · ")}</div>
                </td>
                <td data-label={t("staff.role")}>
                  <div>
                    {canChange(s) ? (
                      <select
                        className="role-select"
                        aria-label={t("staff.role")}
                        disabled={busy}
                        value={s.role}
                        onChange={(e: any) => void send("PATCH", { userId: s.id, role: (e.target as HTMLSelectElement).value })}
                      >
                        {givable.map((role) => (
                          <option key={role} value={role}>
                            {t(ROLES[role].label)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <b>{t(ROLES[s.role].label)}</b>
                    )}
                    <div className="muted small">{t(ROLES[s.role].sees)}</div>
                  </div>
                </td>
                <td data-label={t("staff.pin")}>
                  {canPin(s) ? (
                    <div className="pin-set">
                      <input
                        inputMode="numeric"
                        autoComplete="off"
                        aria-label={`${t("staff.pin")}: ${s.name}`}
                        value={pinDraft[s.id] ?? ""}
                        placeholder={t("staff.pinHint")}
                        onChange={(e: any) => setPinDraft({ ...pinDraft, [s.id]: digits((e.target as HTMLInputElement).value) })}
                      />
                      <button
                        className="btn btn-sm"
                        type="button"
                        disabled={busy || (pinDraft[s.id] ?? "").length < 4}
                        onClick={() =>
                          void send("PATCH", { userId: s.id, pin: pinDraft[s.id] }, t("staff.pinSaved")).then((saved) => {
                            if (saved) setPinDraft({ ...pinDraft, [s.id]: "" });
                          })
                        }
                      >
                        {t("staff.savePin")}
                      </button>
                    </div>
                  ) : null}
                </td>
                <td className="actions">
                  {canChange(s) ? (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void newLink(s)}>
                      {t("password.reset")}
                    </button>
                  ) : null}
                  {canChange(s) ? (
                    <ConfirmButton
                      label={t("staff.remove")}
                      sure={t("staff.removeSure")}
                      disabled={busy}
                      onConfirm={() => void send("DELETE", null, "", `/api/staff?id=${encodeURIComponent(s.id)}`)}
                    >
                      <Icon name="trash" />
                    </ConfirmButton>
                  ) : null}
                </td>
              </tr>
            ))}
            {accountants.map((person) => (
              <tr key={person.email}>
                <td>
                  <b>{person.name || person.email}</b>
                  <div className="muted small">{[person.name ? person.email : "", person.shortId ? `ID\u00A0${showAccountantId(person.shortId)}` : ""].filter(Boolean).join(" · ")}</div>
                </td>
                <td data-label={t("staff.role")}>
                  <div>
                    <b>{t("staff.accountant")}</b> {person.waiting ? <span className="tag warn">{t("acc.waiting")}</span> : null}
                    <div className="muted small">{t("staff.seesAccountant")}</div>
                  </div>
                </td>
                <td />
                <td className="actions">
                  <ConfirmButton
                    label={t("staff.remove")}
                    sure={t("staff.removeSure")}
                    disabled={busy}
                    onConfirm={() => void send("DELETE", null, "", `/api/staff/accountants?email=${encodeURIComponent(person.email)}`).then(loadAccountants)}
                  >
                    <Icon name="trash" />
                  </ConfirmButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form className="card" onSubmit={(e: any) => void onAdd(e)}>
        <h2>{t("staff.add")}</h2>
        <fieldset className="plain" disabled={busy}>
          <div className="role-pick" role="group" aria-label={t("staff.role")}>
            {givable.map((role) => (
              <button key={role} type="button" className={form.role === role ? "active" : ""} aria-pressed={form.role === role} onClick={() => { setFound(null); set({ role, email: "" }); }}>
                <b>{t(ROLES[role].label)}</b>
                <span>{t(ROLES[role].sees)}</span>
              </button>
            ))}
          </div>
          {form.role === "accountant" ? (
            <>
              <p className="muted acc-about">{t("acc.shopHint")}</p>
              <label className="field">
                {t("acc.idField")}
                <input
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  required
                  value={form.email}
                  onChange={(e: any) => {
                    setFound(null);
                    set({ email: (e.target as HTMLInputElement).value });
                  }}
                />
                <span className="muted small">{t("acc.idWhere")}</span>
              </label>
              {found ? (
                <div className="acc-found" role="status">
                  <span className="muted">{t(found.already ? "acc.idAlready" : "acc.idSure")}</span>
                  <b>{found.name}</b>
                  <span className="muted small">
                    {found.email}, ID {showAccountantId(found.id)}
                  </span>
                </div>
              ) : null}
            </>
          ) : (
          <div className="grid-2">
            <label className="field">
              {t("staff.name")}
              <input {...text("name")} required />
            </label>
            <label className="field">
              {t("auth.phone")}
              <input {...text("phone")} />
            </label>
            <label className="field">
              {t("auth.email")}
              <input type="email" autoComplete="off" required {...text("email")} />
            </label>
            <label className="field">
              {t("auth.password")}
              <input type="password" autoComplete="new-password" minLength={6} required {...text("password")} />
            </label>
            <label className="field">
              {t("staff.pin")}
              <input inputMode="numeric" autoComplete="off" value={form.pin} placeholder={t("staff.pinHint")} onChange={(e: any) => set({ pin: digits((e.target as HTMLInputElement).value) })} />
            </label>
            {branches.length > 1 ? (
              <label className="field">
                {t("branch.label")}
                <select value={form.branchId} onChange={(e: any) => set({ branchId: (e.target as HTMLSelectElement).value, terminalId: "" })}>
                  <option value="">{t("branch.all")}</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {form.role === "cashier" && tills.length > 1 ? (
              <label className="field">
                {t("till.label")}
                <select value={form.terminalId} onChange={(e: any) => set({ terminalId: (e.target as HTMLSelectElement).value })}>
                  <option value="">{t("till.all")}</option>
                  {tills
                    .filter((till) => !form.branchId || till.branchId === form.branchId)
                    .map((till) => (
                      <option key={till.id} value={till.id}>
                        {tillName(till.name, locale)}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
          </div>
          )}
          {form.role === "accountant" && found ? (
            <button className="btn btn-primary" type="button" disabled={busy || found.already} onClick={() => void giveFound()}>
              {t("acc.give")}
            </button>
          ) : (
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {t(form.role !== "accountant" ? "staff.add" : form.email.includes("@") ? "acc.give" : "acc.idFind")}
            </button>
          )}
        </fieldset>
      </form>
    </div>
  );
}
