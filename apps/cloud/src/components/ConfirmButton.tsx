"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale } from "./LocaleProvider";

/** Удаление в два нажатия: случайное касание не стирает товар. */
export function ConfirmButton({ children, onConfirm, label }: { children: ReactNode; onConfirm: () => void; label: string }) {
  const { t } = useLocale();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 3000);
    return () => window.clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? "btn btn-danger btn-sm" : "icon-btn"}
      aria-label={armed ? t("common.confirmDelete") : label}
      title={armed ? undefined : label}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? t("common.confirmDelete") : children}
    </button>
  );
}
