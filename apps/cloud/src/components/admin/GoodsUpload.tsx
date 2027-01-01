"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { AdminStore } from "@/lib/admin";
import type { CloudI18nKey } from "@/lib/i18n";
import type { CodelessRow, LineCodes } from "@/lib/product-import";
import { ImportCodes } from "@/components/ImportCodes";
import { ImportUnknown } from "@/components/ImportUnknown";
import type { useAdminApi } from "./useAdminData";

interface Issue {
  line: number;
  text: string;
}

interface Result {
  created: number;
  updated: number;
  /** Файл магазина с ошибкой не загружается целиком, в общей базе пропускаются только сами строки. */
  rejected: boolean;
  issues: Issue[];
  issueCount: number;
  unknown?: string[];
  later?: string[];
}

/** Файл Excel или CSV: в общую базу для всех или сразу в товары одного магазина. */
export function GoodsUpload({ stores, store, api, onDone }: {
  stores: AdminStore[];
  /** Задан на карточке магазина: выбирать, куда грузить, не нужно. */
  store?: AdminStore;
  api: ReturnType<typeof useAdminApi>;
  onDone: () => Promise<void>;
}) {
  const { t } = useLocale();
  const [scope, setScope] = useState<"all" | "one">(store ? "one" : "all");
  const [storeId, setStoreId] = useState(store?.id ?? "");
  const [branchId, setBranchId] = useState("");
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [codeless, setCodeless] = useState<{ file: File; rows: CodelessRow[] } | null>(null);
  const target = store ?? stores.find((s) => s.id === storeId);
  const ready = scope === "all" || Boolean(target);

  async function upload(file: File, codes?: LineCodes) {
    setBusy(true);
    setError("");
    setResult(null);
    const body = new FormData();
    body.set("file", file);
    if (codes) body.set("codes", JSON.stringify(codes));
    const ask = (rows?: CodelessRow[]) => setCodeless(rows?.length ? { file, rows } : null);
    try {
      if (scope === "all") {
        const data = await api<{ imported: number; updated: number; errors: Array<{ line: number; field: string; message: string }>; needCode?: CodelessRow[] }>(
          "/api/admin/catalog/import",
          body
        );
        ask(data.needCode);
        const errors = data.errors.filter((e) => e.field !== "atgCode");
        setResult({
          created: data.imported,
          updated: data.updated,
          rejected: false,
          issueCount: errors.length,
          issues: errors.slice(0, 20).map((e) => ({ line: e.line, text: t(`admin.issue.${e.message === "required" ? e.field : e.message}` as CloudI18nKey) })),
        });
      } else {
        body.set("storeId", target!.id);
        if (branchId) body.set("branchId", branchId);
        type Answer = { created: number; updated: number; errorCount: number; errors: Array<{ line: number; reason: string }>; needCode?: CodelessRow[]; searching?: number; unknown?: string[]; later?: string[] };
        let data: Answer;
        // названия ищутся по штрихкодам частями: пока ищутся, присылаем тот же файл ещё раз
        do {
          data = await api<Answer>("/api/admin/stores/import", body);
          setSearching(data.searching ?? 0);
        } while (data.searching);
        ask(data.needCode);
        if (data.needCode?.length) return;
        setResult({
          created: data.created,
          updated: data.updated,
          rejected: data.errorCount > 0,
          issueCount: data.errorCount,
          issues: data.errors.slice(0, 20).map((e) => ({ line: e.line, text: t(`stock.importReason.${e.reason}` as CloudI18nKey) })),
          unknown: data.unknown,
          later: data.later,
        });
      }
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setSearching(0);
    }
  }

  return (
    <div className="card upload">
      <h3>{t("admin.uploadTitle")}</h3>
      {store ? null : (
        <div className="segmented" role="tablist">
          {(["all", "one"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={scope === id}
              className={scope === id ? "active" : ""}
              onClick={() => {
                setScope(id);
                setResult(null);
                setError("");
              }}
            >
              {t(id === "all" ? "admin.forAll" : "admin.forOne")}
            </button>
          ))}
        </div>
      )}
      <p className="muted">{t(scope === "all" ? "admin.forAllHint" : "admin.forOneHint")}</p>
      {scope === "one" ? (
        <div className="grid-2">
          {store ? null : (
            <label className="field">
              {t("admin.store")}
              <select
                value={storeId}
                onChange={(e: any) => {
                  setStoreId(e.target.value);
                  setBranchId("");
                }}
              >
                <option value="">{t("admin.chooseStore")}</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.publicId}
                  </option>
                ))}
              </select>
            </label>
          )}
          {target && target.branches.length > 1 ? (
            <label className="field">
              {t("receive.branch")}
              <select value={branchId || target.branches[0]!.id} onChange={(e: any) => setBranchId(e.target.value)}>
                {target.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}
      <div className="upload-row">
        <label className={ready && !busy ? "btn btn-primary" : "btn btn-primary disabled"}>
          <Icon name="stock" size={18} /> {busy ? t("common.loading") : t("admin.chooseFile")}
          <input
            type="file"
            accept=".csv,.tsv,.txt,.xlsx"
            hidden
            disabled={!ready || busy}
            onChange={(e: any) => {
              const file = e.target.files?.[0] as File | undefined;
              if (file) void upload(file);
              e.target.value = "";
            }}
          />
        </label>
        <a className="btn btn-ghost" href={scope === "all" ? "/api/admin/catalog/import" : "/api/admin/stores/import"}>
          {t("admin.template")}
        </a>
      </div>
      {searching > 0 ? <p className="muted" role="status">{t("import.searching")} {searching}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {codeless ? (
        <ImportCodes key={codeless.file.name + codeless.rows.length} source="/api/admin/classifiers" rows={codeless.rows} busy={busy} onSubmit={(codes) => void upload(codeless.file, codes)} onCancel={() => setCodeless(null)} />
      ) : null}
      {result ? (
        <div className={result.issueCount > 0 ? "banner warn" : "banner"}>
          <b>
            {result.rejected ? t("admin.uploadRejected") : `${t("admin.added")}: ${result.created} · ${t("admin.updated")}: ${result.updated}`}
            {result.issueCount > 0 ? ` · ${t("admin.badRows")}: ${result.issueCount}` : ""}
          </b>
          {result.issues.length > 0 ? (
            <ul className="issues">
              {result.issues.map((issue, i) => (
                <li key={i}>
                  {t("stock.importLine")} {issue.line}: {issue.text}
                </li>
              ))}
            </ul>
          ) : null}
          <ImportUnknown unknown={result.unknown} later={result.later} />
        </div>
      ) : null}
    </div>
  );
}
