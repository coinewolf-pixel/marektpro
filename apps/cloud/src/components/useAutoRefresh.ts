"use client";

import { useEffect, useRef } from "react";

/**
 * Периодически вызывает `refresh`, пока вкладка открыта (владелец видит продажи кассы почти в реальном времени).
 * Когда вкладка скрыта, запросы не идут; при возврате на вкладку данные обновляются сразу.
 */
export function useAutoRefresh(refresh: () => void | Promise<void>, intervalMs = 10_000): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const run = () => {
      if (document.visibilityState === "visible") void Promise.resolve(latest.current()).catch(() => undefined);
    };
    const timer = window.setInterval(run, intervalMs);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [intervalMs]);
}
