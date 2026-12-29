"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import type { BackupStatus } from "@/lib/backups";
import { formatDateTime } from "@/lib/format";
import { useAdminApi } from "./useAdminData";

export function useBackup(): BackupStatus | null {
  const api = useAdminApi();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  useEffect(() => {
    void api<BackupStatus>("/api/admin/backup").then(setStatus, () => undefined);
  }, [api]);
  return status;
}

export function BackupCard() {
  const { t } = useLocale();
  const status = useBackup();
  if (!status) return null;
  const { last, stale } = status;
  return (
    <section className="card">
      <h2>{t("backup.title")}</h2>
      <p className="muted card-hint">{t("backup.hint")}</p>
      {last ? (
        <dl className="facts">
          <dt>{t("backup.last")}</dt>
          <dd>
            {formatDateTime(last.at)} {stale ? <span className="tag bad">{t("backup.old")}</span> : <span className="tag ok">{t("backup.fresh")}</span>}
          </dd>
          <dt>{t("backup.size")}</dt>
          <dd>{(last.bytes / 1_048_576).toFixed(1)} MB</dd>
        </dl>
      ) : (
        <p className="error">{t("backup.none")}</p>
      )}
      {last?.encrypted ? <p className="muted card-hint">{t("backup.encrypted")}</p> : null}
      {last ? (
        <a className="btn btn-ghost" href="/api/admin/backup?file=1" download>
          {t("backup.download")}
        </a>
      ) : null}
    </section>
  );
}
