"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BackupCard } from "@/components/admin/BackupCard";
import { BillingCard } from "@/components/admin/BillingCard";
import { BotCard } from "@/components/admin/BotCard";
import { ContactsForm } from "@/components/admin/ContactsForm";
import { MailCard } from "@/components/admin/MailCard";
import { useAdminApi, type PlatformSettings } from "@/components/admin/useAdminData";
import { useLocale } from "@/components/LocaleProvider";

export default function AdminSettingsPage() {
  const { t } = useLocale();
  const api = useAdminApi();
  const router = useRouter();
  const [data, setData] = useState<PlatformSettings | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void api<PlatformSettings>("/api/admin/settings")
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, [api]);

  const changed = (next: PlatformSettings) => {
    setData(next);
    // кнопки «Поддержка» и предупреждение в обзоре берут контакты со страницы, поэтому обновляем и её
    router.refresh();
  };

  if (!data) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  return (
    <div className="page">
      <h1>{t("admin.settings")}</h1>
      <BotCard bot={data.bot} onChange={changed} />
      <MailCard data={data} onChange={changed} />
      <BillingCard data={data} onChange={changed} />
      <BackupCard />
      <section className="card">
        <h2>{t("ny.title")}</h2>
        <p className="muted card-hint">{t("ny.hint")}</p>
        <label className="check">
          <input
            type="checkbox"
            checked={data.newYear}
            onChange={(e: { target: HTMLInputElement }) =>
              void api<PlatformSettings>("/api/admin/settings", { action: "newYear", newYear: e.target.checked })
                .then(changed)
                .catch((err: Error) => setError(err.message))
            }
          />
          {t("ny.on")}
        </label>
      </section>
      <ContactsForm
        title={t("admin.contactsTitle")}
        hint={t("admin.contactsHint")}
        fields={["phone", "whatsapp", "telegram", "supportEmail", "email", "addressHy", "addressRu"]}
        contacts={data.contacts}
        onSaved={changed}
      />
      <ContactsForm
        title={t("admin.requisitesTitle")}
        hint={t("admin.requisitesHint")}
        fields={["companyNameHy", "companyNameRu", "bankNameHy", "bankNameRu", "bankAccount", "tin"]}
        contacts={data.contacts}
        onSaved={changed}
      />
    </div>
  );
}
