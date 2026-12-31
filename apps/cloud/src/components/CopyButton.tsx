"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/LocaleProvider";

/** Старые браузеры и программы без доступа к буферу обмена: копируем через скрытое поле. */
function copyByField(text: string): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;opacity:0";
  document.body.append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyByField(text);
  }
}

export function CopyButton({ text, className = "btn btn-primary" }: { text: string; className?: string }) {
  const { t } = useLocale();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button type="button" className={className} aria-live="polite" onClick={() => void copyText(text).then(setCopied)}>
      {t(copied ? "password.copied" : "password.copy")}
    </button>
  );
}
