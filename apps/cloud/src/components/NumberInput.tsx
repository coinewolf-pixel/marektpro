"use client";

import { useState } from "react";

/** Число в строке списка. Применяется по Enter или уходу из поля. */
export function NumberInput({ value, label, parse, onCommit }: { value: number; label: string; parse: (text: string) => number | null; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? String(value)}
      inputMode="decimal"
      aria-label={label}
      onFocus={(e: any) => e.target.select()}
      onChange={(e: any) => setDraft(e.target.value)}
      onKeyDown={(e: any) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => {
        const next = parse(draft ?? "");
        if (next !== null) onCommit(next);
        setDraft(null);
      }}
    />
  );
}
