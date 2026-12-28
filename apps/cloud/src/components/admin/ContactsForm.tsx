"use client";

import { useState, type FormEvent } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { contactIssue, normalizeContact, type SiteContacts } from "@/lib/contacts";
import type { CloudI18nKey } from "@/lib/i18n";
import { useAdminApi, type PlatformSettings } from "./useAdminData";

type Key = keyof SiteContacts;

export function ContactsForm({ title, hint, fields, contacts, onSaved }: {
  title: string;
  hint: string;
  fields: Key[];
  contacts: SiteContacts;
  onSaved: (next: PlatformSettings) => void;
}) {
  const { t } = useLocale();
  const api = useAdminApi();
  const [draft, setDraft] = useState<Partial<SiteContacts>>({});
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const value = (key: Key) => draft[key] ?? contacts[key];
  const issueOf = (key: Key) => contactIssue(key, normalizeContact(key, value(key)));

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    setError("");
    setChecked(true);
    if (fields.some(issueOf)) return;
    setBusy(true);
    try {
      const next = await api<PlatformSettings>("/api/admin/settings", {
        action: "contacts",
        contacts: Object.fromEntries(fields.map((key) => [key, value(key)])),
      });
      onSaved(next);
      setDraft({});
      setChecked(false);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={(e: FormEvent) => void save(e)} noValidate>
      <h2>{title}</h2>
      <p className="muted card-hint">{hint}</p>
      <div className="grid-2 tight">
        {fields.map((key) => {
          const issue = checked ? issueOf(key) : null;
          return (
            <label className="field" key={key}>
              {t(`admin.contact.${key}` as CloudI18nKey)}
              <input
                value={value(key)}
                aria-invalid={issue ? "true" : undefined}
                onChange={(e: { target: HTMLInputElement }) => {
                  setSaved(false);
                  setDraft({ ...draft, [key]: e.target.value });
                }}
              />
              {issue ? <span className="hint-bad">{t(issue === "required" ? "admin.contactRequired" : "admin.contactInvalid")}</span> : null}
            </label>
          );
        })}
      </div>
      <div className="form-foot">
        <button className="btn btn-primary" type="submit" disabled={busy || Object.keys(draft).length === 0}>
          {t("common.save")}
        </button>
        {saved ? <span className="tag ok">{t("admin.saved")}</span> : null}
        {error ? <span className="error">{error}</span> : null}
      </div>
    </form>
  );
}
