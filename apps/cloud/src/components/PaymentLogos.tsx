"use client";

import { useLocale } from "./LocaleProvider";
import { useUi } from "./UiProvider";

/** Чем можно заплатить сейчас: перевод по счёту всегда, карты и Idram после подключения. */
export function PayWays({ compact }: { compact?: boolean }) {
  const { payOnline } = useUi();
  const { t } = useLocale();
  return payOnline ? <PaymentLogos compact={compact} /> : <p>{t("footer.transfer")}</p>;
}

export function PaymentLogos({ compact = false }: { compact?: boolean }) {
  const height = compact ? 28 : 36;
  return (
    <div className="pay-logos" aria-label="Idram, ArCa, Visa, Mastercard">
      <svg width={compact ? 78 : 96} height={height} viewBox="0 0 96 36" role="img" aria-label="Idram">
        <rect width="96" height="36" rx="6" fill="#6B2D8B" />
        <text x="48" y="23" textAnchor="middle" fill="#fff" fontFamily="Arial, sans-serif" fontSize="14" fontWeight="700">
          Idram
        </text>
      </svg>
      <svg width={compact ? 78 : 96} height={height} viewBox="0 0 96 36" role="img" aria-label="ArCa">
        <rect width="96" height="36" rx="6" fill="#0B3A6E" />
        <text x="48" y="23" textAnchor="middle" fill="#F5C518" fontFamily="Arial, sans-serif" fontSize="15" fontWeight="800">
          ArCa
        </text>
      </svg>
      <svg width={compact ? 78 : 96} height={height} viewBox="0 0 96 36" role="img" aria-label="Visa">
        <rect width="96" height="36" rx="6" fill="#1A1F71" />
        <text x="48" y="24" textAnchor="middle" fill="#fff" fontFamily="Arial, sans-serif" fontSize="16" fontWeight="800" fontStyle="italic">
          VISA
        </text>
      </svg>
      <svg width={compact ? 78 : 96} height={height} viewBox="0 0 96 36" role="img" aria-label="Mastercard">
        <rect width="96" height="36" rx="6" fill="#111" />
        <circle cx="40" cy="18" r="10" fill="#EB001B" />
        <circle cx="56" cy="18" r="10" fill="#F79E1B" />
        <path d="M48 10.2a10 10 0 0 1 0 15.6 10 10 0 0 1 0-15.6z" fill="#FF5F00" />
      </svg>
    </div>
  );
}
