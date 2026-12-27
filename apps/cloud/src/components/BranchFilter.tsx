"use client";

import { useEffect, useState } from "react";
import { useLocale } from "./LocaleProvider";

export interface BranchOption {
  id: string;
  publicId: string;
  name: string;
  address: string;
}

const STORAGE_KEY = "mp_branch";

export function readStoredBranch(): string {
  if (typeof window === "undefined") return "all";
  return window.localStorage.getItem(STORAGE_KEY) || "all";
}

export function BranchFilter({
  value,
  onChange,
  allowAll = true,
}: {
  value: string;
  onChange: (branchId: string) => void;
  allowAll?: boolean;
}) {
  const { t } = useLocale();
  const [branches, setBranches] = useState<BranchOption[]>([]);

  useEffect(() => {
    void fetch("/api/branches")
      .then((r) => r.json())
      .then((data: { branches?: BranchOption[] }) => {
        const next = data.branches ?? [];
        setBranches(next);
        if (!allowAll && next[0] && (value === "all" || !next.some((b) => b.id === value))) {
          onChange(next[0].id);
        }
      });
  }, [allowAll, onChange, value]);

  // один вариант: выбирать нечего
  if (branches.length < 2) return null;

  return (
    <label className="field filter">
      {t("branch.label")}
      <select
        value={value}
        onChange={(e: { target: HTMLSelectElement }) => {
          const next = e.target.value;
          window.localStorage.setItem(STORAGE_KEY, next);
          onChange(next);
        }}
      >
        {allowAll ? <option value="all">{t("branch.all")}</option> : null}
        {branches.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name} · {branch.publicId}
          </option>
        ))}
      </select>
    </label>
  );
}

export function branchQuery(branchId: string): string {
  return branchId ? `?branchId=${encodeURIComponent(branchId)}` : "";
}
