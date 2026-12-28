import { useRef, useState } from "react";
import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";

/** Сообщение главного процесса словами для человека; незнакомое показываем как есть. */
export function deviceErrorText(locale: Locale, raw: string): string {
  const text = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, "");
  if (text.startsWith("barcode_taken:")) return `${dt(locale, "error.barcodeTaken")} ${text.slice("barcode_taken:".length)}`;
  if (text.startsWith("already_received")) return dt(locale, "receive.already");
  if (text.startsWith("label_printer_missing")) return dt(locale, "label.missing");
  if (text.startsWith("label_print")) return `${dt(locale, "label.failed")} ${text.replace(/^label_print_\w+:?\s*/, "")}`.trim();
  if (/ESC\/POS printer|EHOSTUNREACH|ECONNREFUSED|ENETUNREACH/.test(text)) return dt(locale, "label.noPrinter");
  if (/Invalid ԱՏԳ/.test(text)) return dt(locale, "error.invalidAtg");
  return text || dt(locale, "error.generic");
}

export function useDeviceAction(locale: Locale): {
  busy: boolean;
  error: string;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const run = async (action: () => Promise<unknown>) => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (err) {
      setError(deviceErrorText(locale, err instanceof Error ? err.message : String(err)));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}
