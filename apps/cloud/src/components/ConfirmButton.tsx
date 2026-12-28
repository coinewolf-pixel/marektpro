"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useLocale } from "./LocaleProvider";

/** Важное действие в два нажатия: случайное касание ничего не стирает и не отключает. */
export function ConfirmButton({ children, onConfirm, label, sure, className = "icon-btn", disabled }: {
  children: ReactNode;
  onConfirm: () => void;
  label: string;
  /** Вопрос перед вторым нажатием; без него спрашиваем про удаление. */
  sure?: string;
  className?: string;
  disabled?: boolean;
}) {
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
      disabled={disabled}
      className={armed ? "btn btn-danger btn-sm" : className}
      aria-label={armed ? (sure ?? t("common.confirmDelete")) : label}
      title={armed ? undefined : label}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? (sure ?? t("common.confirmDelete")) : children}
    </button>
  );
}
