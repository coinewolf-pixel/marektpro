"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchProductByBarcode } from "@marketpro/shared";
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
}

interface Line {
  productId: string;
  qty: number;
  discountPct: number;
}

const NOTES = [1000, 2000, 5000, 10000, 20000];

export default function PosPage() {
  const { t, locale } = useLocale();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [query, setQuery] = useState("");
  const [slot, setSlot] = useState(1);
  const [queues, setQueues] = useState<Record<number, Line[]>>({});
  const [lines, setLines] = useState<Line[]>([]);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [preview, setPreview] = useState<{ ok: boolean; total: number; error?: string; payload?: unknown } | null>(null);
  const [cash, setCash] = useState(0);
  const [message, setMessage] = useState("");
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
    inputRef.current?.focus();
  }, [load]);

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

  const total = useMemo(() => {
    return lines.reduce((sum, line) => {
      const product = products.find((p) => p.id === line.productId);
      if (!product) return sum;
      const gross = product.salePriceAmd * line.qty;
      return sum + Math.round(gross - (gross * line.discountPct) / 100);
    }, 0);
  }, [lines, products]);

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
    inputRef.current?.focus();
  }

  async function refreshPreview(cashAmd: number, cardAmd: number, idramAmd: number) {
    const res = await fetch("/api/pos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "preview", lines, cashAmd, cardAmd, idramAmd, branchId }),
    });
    setPreview(await res.json());
  }

  async function pay(method: "cash" | "card" | "idram" | "mixed") {
    if (!shiftOpen) {
      setMessage(t("pos.needShift"));
      return;
    }
    if (method === "cash" && cash > 0 && cash < total) {
      setMessage(t("pos.needCash"));
      return;
    }
    const tendered = method === "cash" ? (cash > 0 ? cash : total) : cash;
    const cashAmd = method === "cash" ? total : method === "mixed" ? Math.min(Math.max(tendered, 0), total) : 0;
    const cardAmd = method === "card" ? total : method === "mixed" ? Math.max(0, total - cashAmd) : 0;
    const idramAmd = method === "idram" ? total : 0;
    const change = method === "cash" ? Math.max(0, tendered - total) : 0;
    await refreshPreview(cashAmd, cardAmd, idramAmd);
    const res = await fetch("/api/pos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "sale", lines, cashAmd, cardAmd, idramAmd, branchId }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setMessage(data.error || t("pos.blocked"));
      return;
    }
    setLines([]);
    setCash(0);
    setMessage(`${t("pos.paid")} · ${t("pos.change")}: ${change}`);
    await persistQueue(slot, []);
    await load();
  }

  async function openShift() {
    await fetch("/api/pos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "openShift", openingCashAmd: 0, branchId }),
    });
    setShiftOpen(true);
  }

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.pos")}</h1>
      <BranchFilter value={branchId} onChange={setBranchId} allowAll={false} />
      <p className="muted">{t("pos.hotkeys")}</p>
      {message ? <p className="banner">{message}</p> : null}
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
            {t("hero.total")}: {total} {t("common.amd")}
          </h3>
        </div>
        <div className="card">
          <h3>{t("pos.numpad")}</h3>
          <div className="numpad">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "00", "C"].map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (key === "C") setCash(0);
                  else setCash((prev) => Number(`${prev}${key}`));
                }}
              >
                {key}
              </button>
            ))}
          </div>
          <p>
            {t("pos.payCash")}: {cash} · {t("pos.change")}: {Math.max(0, cash - total)}
          </p>
          <div className="notes">
            {NOTES.map((n) => (
              <button key={n} type="button" onClick={() => setCash(n)}>
                {n} ֏
              </button>
            ))}
          </div>
          <div className="paygrid" style={{ marginTop: 10 }}>
            <button type="button" onClick={() => void pay("cash")}>
              {t("pos.payCash")}
            </button>
            <button type="button" onClick={() => void pay("card")}>
              {t("pos.payCard")}
            </button>
            <button type="button" onClick={() => void pay("idram")}>
              {t("pos.payIdram")}
            </button>
            <button type="button" onClick={() => void pay("mixed")}>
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
              {t("hero.total")}: {total}
            </div>
          </div>
          {message ? <p className="banner">{message}</p> : null}
        </div>
      </div>
    </div>
  );
}
