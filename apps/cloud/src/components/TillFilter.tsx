"use client";

import { tillName } from "@marketpro/shared";
import { useEffect, useState } from "react";
import { useLocale } from "./LocaleProvider";

export interface TillOption {
  id: string;
  publicId: string;
  name: string;
  branchId: string;
}

const STORAGE_KEY = "mp_till";

export function readStoredTill(): string {
  if (typeof window === "undefined") return "all";
  return window.localStorage.getItem(STORAGE_KEY) || "all";
}

export function TillFilter({
  value,
  branchId,
  onChange,
}: {
  value: string;
  branchId: string;
  onChange: (terminalId: string) => void;
}) {
  const { t, locale } = useLocale();
  const [tills, setTills] = useState<TillOption[]>([]);

  useEffect(() => {
    void fetch("/api/branches")
      .then((r) => r.json())
      .then((data: { terminals?: TillOption[] }) => {
        const next = (data.terminals ?? []).filter((till) => branchId === "all" || till.branchId === branchId);
        setTills(next);
        if (value !== "all" && !next.some((till) => till.id === value)) onChange("all");
      });
  }, [branchId, onChange, value]);

  // один вариант: выбирать нечего
  if (tills.length < 2) return null;

  return (
    <label className="field filter">
      {t("till.label")}
      <select
        value={value}
        onChange={(e: { target: HTMLSelectElement }) => {
          const next = e.target.value;
          window.localStorage.setItem(STORAGE_KEY, next);
          onChange(next);
        }}
      >
        <option value="all">{t("till.all")}</option>
        {tills.map((till) => (
          <option key={till.id} value={till.id}>
            {tillName(till.name, locale)} · {till.publicId}
          </option>
        ))}
      </select>
    </label>
  );
}

export function tillQuery(branchId: string, terminalId: string): string {
  const params = new URLSearchParams();
  if (branchId) params.set("branchId", branchId);
  if (terminalId) params.set("terminalId", terminalId);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}
