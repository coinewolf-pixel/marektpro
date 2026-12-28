"use client";

import { useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import { formatDateTime } from "@/lib/format";

export interface PasswordLinkData {
  url: string;
  expiresAt: string;
}

/** Одноразовая ссылка на новый пароль: человек придумывает пароль сам, пересылать пароли не нужно. */
export function PasswordLink({ link }: { link: PasswordLinkData }) {
  const { t } = useLocale();
  const [copied, setCopied] = useState("");
  return (
    <div className="password-link">
      <input readOnly value={link.url} aria-label={t("password.link")} onFocus={(e: any) => e.target.select()} />
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={() =>
          void navigator.clipboard.writeText(link.url).then(
            () => setCopied(link.url),
            () => undefined
          )
        }
      >
        {t(copied === link.url ? "password.copied" : "password.copy")}
      </button>
      <p className="muted small">
        {t("password.linkHint")} {formatDateTime(link.expiresAt)}
      </p>
    </div>
  );
}
