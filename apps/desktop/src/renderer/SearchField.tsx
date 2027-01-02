import { useState, useSyncExternalStore, type RefObject } from "react";
import { Icon } from "./Icon";
import { dt } from "./i18n";
import { onPhone } from "./Camera";
import type { Locale } from "@marketpro/shared";

/**
 * Текст поля поиска живёт отдельно от экрана кассы. Сканер печатает в это поле десятки знаков подряд, и раньше на каждый
 * перерисовывалась вся касса: на слабом телефоне она не успевала, и часть знаков пропадала.
 */
export interface SearchText {
  get(): string;
  set(text: string): void;
  subscribe(listener: () => void): () => void;
}

export function createSearchText(): SearchText {
  let value = "";
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(text) {
      if (text === value) return;
      value = text;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Строка «сканируйте или ищите»: набранное по Enter уходит в `onEnter`. */
export function SearchField({ locale, text, inputRef, onEnter }: { locale: Locale; text: SearchText; inputRef: RefObject<HTMLInputElement | null>; onEnter: (typed: string) => void }) {
  const query = useSyncExternalStore(text.subscribe, text.get);
  /** На телефоне клавиатура выезжает, только когда поля коснулись пальцем. */
  const [typing, setTyping] = useState(false);
  return (
    <>
      <input
        id="barcode-input"
        ref={inputRef}
        autoComplete="off"
        inputMode={onPhone() && !typing ? "none" : "search"}
        onPointerDown={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        value={query}
        placeholder={dt(locale, "pos.searchHint")}
        aria-label={dt(locale, "pos.searchHint")}
        onChange={(e) => text.set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && query.trim()) {
            e.preventDefault();
            e.stopPropagation();
            onEnter(query.trim());
          }
        }}
      />
      {query ? (
        <button className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={() => { text.set(""); inputRef.current?.focus(); }}>
          <Icon name="close" size={18} />
        </button>
      ) : null}
    </>
  );
}
