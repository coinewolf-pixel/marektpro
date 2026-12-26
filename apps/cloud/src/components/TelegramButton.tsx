"use client";

import { telegramUrl } from "@/lib/legal-config";

export function TelegramIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M21.6 4.2 3.4 11.2c-1.2.5-1.2 1.2-.2 1.5l4.7 1.5 1.8 5.5c.2.7.4 1 1 1 .5 0 .8-.2 1.1-.6l2.5-2.4 5.2 3.8c1 .7 1.7.3 2-.8L22.8 5.6c.4-1.4-.5-2-1.2-1.4zM9.6 14.1l8.9-5.6c.4-.3.8-.1.5.2l-7.6 6.9-.3 3.2-1.5-4.7z"
      />
    </svg>
  );
}

export function TelegramButton({
  label,
  className = "btn btn-telegram",
}: {
  label: string;
  className?: string;
}) {
  return (
    <a className={className} href={telegramUrl()} target="_blank" rel="noopener noreferrer">
      <TelegramIcon />
      {label}
    </a>
  );
}

export function FloatingTelegram({ label }: { label: string }) {
  return (
    <a className="tg-float" href={telegramUrl()} target="_blank" rel="noopener noreferrer" aria-label={label}>
      <TelegramIcon size={22} />
      <span className="tg-float-label">{label}</span>
    </a>
  );
}
