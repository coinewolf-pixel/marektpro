"use client";

import { useCallback, useEffect, useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import type { OpenCatalogStatus } from "@/lib/open-catalog";

/** Открытая база штрихкодов: сколько товаров, какого числа собрана, скачана ли на сервер. */
export function OpenCatalogCard({ api }: { api: <T>(url: string, body?: unknown) => Promise<T> }) {
  const { t, locale } = useLocale();
  const [status, setStatus] = useState<OpenCatalogStatus | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setStatus(await api<OpenCatalogStatus>("/api/admin/catalog/open"));
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [api]);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!status?.loading) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [load, status?.loading]);

  async function update() {
    try {
      setStatus(await api<OpenCatalogStatus>("/api/admin/catalog/open", {}));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="card">
      <h2>{t("admin.openBase")}</h2>
      <p className="hint">{t("admin.openBaseHint")}</p>
      {status?.ready ? (
        <p>
          <b>{formatAmdAmount(status.products)}</b> {t("admin.openBaseGoods")} ({t("admin.openBaseArm")}: {formatAmdAmount(status.armenian)}) ·{" "}
          {status.builtAt ? new Date(status.builtAt).toLocaleDateString(locale === "hy" ? "hy-AM" : "ru-RU") : ""}
        </p>
      ) : null}
      {status && !status.ready && !status.loading ? <p>{t("admin.openBaseNone")}</p> : null}
      {status?.loading ? <p className="muted" role="status">{t("admin.openBaseLoading")}</p> : null}
      {error || status?.error ? <p className="error">{error || status?.error}</p> : null}
      <button type="button" className="btn btn-ghost" disabled={!status || status.loading} onClick={() => void update()}>
        {t("admin.openBaseUpdate")}
      </button>
    </section>
  );
}
