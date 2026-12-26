"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AMD_BANKNOTES,
  addBanknote,
  applyTenderKey,
  calculateCashTender,
  cashDueForPayment,
  effectiveTenderedAmd,
  fiscalPaymentSplit,
  filterQuickTileProducts,
  formatAmdAmount,
  matchProductByBarcode,
  parseTenderInput,
} from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { BranchFilter, branchQuery, readStoredBranch } from "@/components/BranchFilter";

interface Product {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  salePriceAmd: number;
  unit: string;
  barcodes: string[];
  weightPlu?: string | null;
  adgCode: string;
  dep: number;
  isQuickTile?: boolean;
}

interface Line {
  productId: string;
  qty: number;
  discountPct: number;
}

const NUMPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫", "C"] as const;

export default function PosPage() {
  const { t, locale } = useLocale();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const tenderRef = useRef<HTMLInputElement | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [query, setQuery] = useState("");
  const [slot, setSlot] = useState(1);
  const [queues, setQueues] = useState<Record<number, Line[]>>({});
  const [lines, setLines] = useState<Line[]>([]);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [preview, setPreview] = useState<{ ok: boolean; total: number; error?: string; payload?: unknown } | null>(null);
  const [tenderInput, setTenderInput] = useState("");
  const [cashPart, setCashPart] = useState(0);
  const [payMethod, setPayMethod] = useState<"cash" | "card" | "idram" | "mixed">("cash");
  const [message, setMessage] = useState("");
  const [payFailed, setPayFailed] = useState(false);
  const [branchId, setBranchId] = useState("all");

  useEffect(() => {
    setBranchId(readStoredBranch());
  }, []);

  const load = useCallback(async () => {
    const res = await fetch(`/api/pos${branchQuery(branchId)}`);
    const data = (await res.json()) as {
      products: Product[];
      queues: Array<{ slot: number; items: Line[] }>;
      shift: { id: string } | null;
    };
    setProducts(data.products);
    const map: Record<number, Line[]> = {};
    for (const q of data.queues) map[q.slot] = q.items;
    setQueues(map);
    setShiftOpen(Boolean(data.shift));
  }, [branchId]);

  useEffect(() => {
    void load();
    const active = document.activeElement as HTMLElement | null;
    const tag = active?.tagName ?? "";
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
      inputRef.current?.focus();
    }
  }, [load]);

  const total = useMemo(() => {
    return lines.reduce((sum, line) => {
      const product = products.find((p) => p.id === line.productId);
      if (!product) return sum;
      const gross = product.salePriceAmd * line.qty;
      return sum + Math.round(gross - (gross * line.discountPct) / 100);
    }, 0);
  }, [lines, products]);

  const tenderedAmd = parseTenderInput(tenderInput);
  const cashDue = cashDueForPayment(payMethod, total, cashPart);
  const tender = calculateCashTender(cashDue, tenderedAmd);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F2") {
        event.preventDefault();
        void pay("cash");
      }
      if (event.key === "F4") {
        event.preventDefault();
        void hold();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function addProduct(product: Product, qty = 1) {
    if (!shiftOpen) {
      setMessage(t("pos.needShift"));
      return false;
    }
    setLines((prev) => {
      const existing = prev.find((l) => l.productId === product.id);
      if (existing) return prev.map((l) => (l.productId === product.id ? { ...l, qty: l.qty + qty } : l));
      return [...prev, { productId: product.id, qty, discountPct: 0 }];
    });
    return true;
  }

  function onScan(value: string) {
    const match = matchProductByBarcode(value, products);
    if (match) {
      if (addProduct(match.product, match.qty)) setQuery("");
      return;
    }
    const needle = value.toLowerCase();
    const found = products.find(
      (p) =>
        p.sku.toLowerCase() === needle ||
        p.sku.toLowerCase().includes(needle) ||
        p.nameHy.toLowerCase().includes(needle) ||
        p.nameRu.toLowerCase().includes(needle)
    );
    if (found) {
      if (addProduct(found, 1)) {
        setQuery("");
        setMessage("");
      }
      return;
    }
    setMessage(t("pos.notFound"));
  }

  async function persistQueue(nextSlot: number, items: Line[]) {
    await fetch("/api/pos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "queue", slot: nextSlot, lines: items, branchId }),
    });
  }

  async function hold() {
    await persistQueue(slot, lines);
    setQueues((prev) => ({ ...prev, [slot]: lines }));
    setMessage(t("pos.queue") + " " + slot);
  }

  async function switchSlot(next: number) {
    await persistQueue(slot, lines);
    setSlot(next);
    setLines(queues[next] ?? []);
    const active = document.activeElement as HTMLElement | null;
    const tag = active?.tagName ?? "";
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
      inputRef.current?.focus();
    }
  }

  async function refreshPreview(cashAmd: number, cardAmd: number, idramAmd: number) {
    const res = await fetch("/api/pos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "preview", lines, cashAmd, cardAmd, idramAmd, branchId }),
    });
    setPreview(await res.json());
  }

  function setTenderedAmount(amount: number) {
    setTenderInput(amount > 0 ? String(Math.round(amount)) : "");
  }

  function onNumpad(key: string) {
    setTenderInput((prev) => applyTenderKey(prev, key));
    tenderRef.current?.focus();
  }

  async function pay(method: "cash" | "card" | "idram" | "mixed") {
    if (!shiftOpen) {
      setMessage(t("pos.needShift"));
      return;
    }
    setPayMethod(method);
    setPayFailed(false);
    const due = cashDueForPayment(method, total, cashPart);
    const live = calculateCashTender(due, tenderedAmd);
    if ((method === "cash" || method === "mixed") && live.status === "short") {
      setMessage(t("pos.needCash"));
      return;
    }
    const split = fiscalPaymentSplit(method, total, cashPart);
    const tendered = method === "cash" || method === "mixed" ? effectiveTenderedAmd(tenderedAmd, due) : 0;
    const settled = calculateCashTender(due, tendered);
    try {
      await refreshPreview(split.cashAmd, split.cardAmd, split.idramAmd);
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "sale",
          lines,
          cashAmd: split.cashAmd,
          cardAmd: split.cardAmd,
          idramAmd: split.idramAmd,
          branchId,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setPayFailed(true);
        setMessage(`${t("pos.payFailed")} ${data.error || t("pos.blocked")}`);
        return;
      }
      setLines([]);
      setTenderInput("");
      setCashPart(0);
      setPayMethod("cash");
      setPayFailed(false);
      setMessage(
        `${t("pos.paid")} · ${t("pos.tendered")}: ${formatAmdAmount(tendered)} ${t("common.amd")} · ${t("pos.changeLive")}: ${formatAmdAmount(settled.changeAmd)} ${t("common.amd")}`
      );
      await persistQueue(slot, []);
      await load();
      inputRef.current?.focus();
    } catch (error) {
      setPayFailed(true);
      setMessage(`${t("pos.payFailed")} ${error instanceof Error ? error.message : t("pos.blocked")}`);
    }
  }

  async function openShift() {
    await fetch("/api/pos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "openShift", openingCashAmd: 0, branchId }),
    });
    setShiftOpen(true);
  }

  const quickTiles = filterQuickTileProducts(products);
  const readoutLabel = tender.status === "short" ? t("pos.remaining") : t("pos.changeLive");
  const readoutAmount = tender.status === "short" ? tender.remainingAmd : tender.changeAmd;
  const readoutClass =
    tender.status === "short" ? "short" : tender.status === "change" || tender.status === "exact" ? "ok" : "neutral";

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.pos")}</h1>
      <BranchFilter value={branchId} onChange={setBranchId} allowAll={false} />
      <p className="muted">{t("pos.hotkeys")}</p>
      {message && !payFailed ? <p className="banner">{message}</p> : null}
      {!shiftOpen ? (
        <button className="btn btn-primary" type="button" onClick={() => void openShift()}>
          {t("pos.openShift")}
        </button>
      ) : null}
      <div className="queues">
        {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
          <button key={n} className={slot === n ? "active" : ""} type="button" onClick={() => void switchSlot(n)}>
            {t("pos.queue")} {n}
          </button>
        ))}
      </div>
      <div className="pos-layout">
        <div className="card">
          <input
            ref={inputRef}
            id="barcode-input"
            className="search"
            style={{ width: "100%", marginBottom: 12 }}
            placeholder={t("products.search")}
            value={query}
            onChange={(e: any) => setQuery((e.target as HTMLInputElement).value)}
            onKeyDown={(e: any) => {
              if (e.key === "Enter") onScan(query.trim());
            }}
          />
          <table className="table">
            <thead>
              <tr>
                <th>{t("products.nameHy")}</th>
                <th>{t("pos.qty")}</th>
                <th>{t("pos.discount")}</th>
                <th>{t("pos.lineTotal")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const product = products.find((p) => p.id === line.productId);
                if (!product) return null;
                const gross = product.salePriceAmd * line.qty;
                const lineTotal = Math.round(gross - (gross * line.discountPct) / 100);
                return (
                  <tr key={line.productId}>
                    <td>
                      {locale === "hy" ? product.nameHy : product.nameRu}
                      <div className="muted">
                        {product.adgCode} · dep {product.dep}
                      </div>
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.001"
                        value={line.qty}
                        onChange={(e: any) =>
                          setLines((prev) =>
                            prev.map((l) =>
                              l.productId === line.productId ? { ...l, qty: Number((e.target as HTMLInputElement).value) } : l
                            )
                          )
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        value={line.discountPct}
                        onChange={(e: any) =>
                          setLines((prev) =>
                            prev.map((l) =>
                              l.productId === line.productId
                                ? { ...l, discountPct: Number((e.target as HTMLInputElement).value) }
                                : l
                            )
                          )
                        }
                      />
                    </td>
                    <td>{lineTotal}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {lines.length === 0 ? <p>{t("pos.empty")}</p> : null}
          <h3>
            {t("hero.total")}: {formatAmdAmount(total)} {t("common.amd")}
          </h3>
          <h3>{t("pos.quickTiles")}</h3>
          {quickTiles.length === 0 ? (
            <p className="muted">{t("pos.quickTilesEmpty")}</p>
          ) : (
            <div className="quick-tiles">
              {quickTiles.map((product) => (
                <button key={product.id} className="quick-tile" type="button" onClick={() => addProduct(product, 1)}>
                  <b>{locale === "hy" ? product.nameHy : product.nameRu}</b>
                  <span>
                    {formatAmdAmount(product.salePriceAmd)} {t("common.amd")}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <h3>{t("pos.numpad")}</h3>
          <div className="tender-panel">
            <label className="tender-field">
              {t("pos.tendered")}
              <input
                ref={tenderRef}
                id="tendered-input"
                className="tender-input"
                inputMode="numeric"
                autoComplete="off"
                value={tenderInput}
                onChange={(e: any) => setTenderInput(String((e.target as HTMLInputElement).value).replace(/\D/g, "").slice(0, 9))}
              />
            </label>
            <div className={`change-readout ${readoutClass}`} aria-live="polite">
              <span>{readoutLabel}</span>
              <strong>
                {formatAmdAmount(readoutAmount)} {t("common.amd")}
              </strong>
            </div>
          </div>
          {payMethod === "mixed" ? (
            <label className="tender-field" style={{ marginBottom: 10 }}>
              {t("pos.cashPart")}
              <input
                className="tender-input"
                inputMode="numeric"
                value={cashPart || ""}
                onChange={(e: any) => setCashPart(parseTenderInput(String((e.target as HTMLInputElement).value)))}
              />
            </label>
          ) : null}
          <div className="numpad">
            {NUMPAD_KEYS.map((key) => (
              <button key={key} type="button" onClick={() => onNumpad(key)}>
                {key}
              </button>
            ))}
          </div>
          <div className="notes">
            {AMD_BANKNOTES.map((n) => (
              <button key={n} type="button" onClick={() => setTenderedAmount(addBanknote(tenderedAmd, n))}>
                +{formatAmdAmount(n)}
              </button>
            ))}
            <button type="button" onClick={() => setTenderedAmount(cashDue)}>
              {t("pos.exact")}
            </button>
            <button type="button" onClick={() => setTenderInput("")}>
              {t("pos.clearTender")}
            </button>
          </div>
          <div className="paygrid" style={{ marginTop: 10 }}>
            <button
              type="button"
              className={payMethod === "cash" ? "active" : ""}
              onClick={() => {
                setPayMethod("cash");
                void pay("cash");
              }}
            >
              {t("pos.payCash")}
            </button>
            <button
              type="button"
              className={payMethod === "card" ? "active" : ""}
              onClick={() => {
                setPayMethod("card");
                void pay("card");
              }}
            >
              {t("pos.payCard")}
            </button>
            <button
              type="button"
              className={payMethod === "idram" ? "active" : ""}
              onClick={() => {
                setPayMethod("idram");
                void pay("idram");
              }}
            >
              {t("pos.payIdram")}
            </button>
            <button
              type="button"
              className={payMethod === "mixed" ? "active" : ""}
              onClick={() => {
                if (payMethod !== "mixed") {
                  setPayMethod("mixed");
                  return;
                }
                void pay("mixed");
              }}
            >
              {t("pos.payMixed")}
            </button>
            <button type="button" onClick={() => void hold()}>
              {t("pos.queue")}
            </button>
          </div>
          <h3>{t("pos.preview")}</h3>
          <div className="receipt-preview">
            {preview?.ok === false ? <div className="error">{preview.error || t("error.missingAtg")}</div> : null}
            {lines.map((line) => {
              const product = products.find((p) => p.id === line.productId);
              if (!product) return null;
              return (
                <div key={line.productId}>
                  {product.nameHy} · {product.adgCode} · dep {product.dep} · {line.qty} {product.unit}
                </div>
              );
            })}
            <div>
              {t("hero.total")}: {formatAmdAmount(total)} {t("common.amd")}
            </div>
            <div>
              {t("pos.tendered")}: {formatAmdAmount(tenderedAmd)} {t("common.amd")}
            </div>
            <div>
              {tender.status === "short" ? t("pos.remaining") : t("pos.changeLive")}:{" "}
              {formatAmdAmount(tender.status === "short" ? tender.remainingAmd : tender.changeAmd)} {t("common.amd")}
            </div>
          </div>
          {message ? <p className={payFailed ? "banner warn" : "banner"}>{message}</p> : null}
          {payFailed && lines.length > 0 ? (
            <div className="pay-fail-actions">
              <button className="btn btn-primary" type="button" onClick={() => void pay(payMethod)}>
                {t("pos.retryPay")}
              </button>
              <button
                className="btn btn-navy"
                type="button"
                onClick={() => {
                  setPayMethod("cash");
                  setPayFailed(false);
                  setMessage("");
                  tenderRef.current?.focus();
                }}
              >
                {t("pos.switchCash")}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
