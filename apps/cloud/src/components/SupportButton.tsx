"use client";

import { supportUrl } from "@/lib/contacts";
import { Icon } from "./Icon";
import { useUi } from "./UiProvider";

/** Кнопка поддержки: Telegram (или бот), а пока он не указан в админке, почта. */
export function SupportButton({ label, className = "btn btn-telegram" }: { label: string; className?: string }) {
  const { contacts } = useUi();
  return (
    <a className={className} href={supportUrl(contacts)} target="_blank" rel="noopener noreferrer">
      <Icon name={contacts.telegram ? "telegram" : "support"} />
      {label}
    </a>
  );
}

export function FloatingSupport({ label }: { label: string }) {
  const { contacts } = useUi();
  return (
    <a className="tg-float" href={supportUrl(contacts)} target="_blank" rel="noopener noreferrer" aria-label={label}>
      <Icon name={contacts.telegram ? "telegram" : "support"} size={22} />
      <span className="tg-float-label">{label}</span>
    </a>
  );
}
