import { HdmSpyCard, UpdateBanner, UpdateSettingsCard } from "./UpdateBanner";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AMD_BANKNOTES,
  addBanknote,
  applyTenderKey,
  calculateCashTender,
  cashDueForPayment,
  effectiveTenderedAmd,
  filterQuickTileProducts,
  formatAmdAmount,
  generateInternalBarcode,
  hasPermission,
  parseTenderInput,
  suggestQuickTile,
  type Locale,
  type Role,
} from "@marketpro/shared";
import { HidKeyboardWedgeScanner } from "../devices/scanner";
import { cartTotalAmd, lineTotalAmd } from "../shared/money";
import { shouldYieldKeyboard } from "../shared/focus-guard";
import { cartAfterFiscalCheckout, localizeCheckoutError, successBannerAfterCartChange } from "../shared/pos-checkout";
import { visiblePosTabs } from "../shared/session-state";
import type {
  CartLine,
  DesktopGate,
  DesktopSettings,
  HardwareStatus,
  HdmDiscoverHit,
  HdmTestResult,
  HeldQueueRecord,
  LocalNetworkInfo,
  PaymentMethod,
  ProductRecord,
  ReceiptRecord,
  SyncStatus,
  UserRecord,
} from "../shared/types";
import { ActivateScreen, LanguageToggle, PinScreen } from "./AuthScreens";
import { dt } from "./i18n";

type Tab = "pos" | "receipts" | "shift" | "products" | "hardware";

const NUMPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫", "C"] as const;

function productName(locale: Locale, p: { nameHy: string; nameRu: string }): string {
  return locale === "hy" ? p.nameHy : p.nameRu;
}

function roleLabel(locale: Locale, role: Role): string {
  if (role === "cashier") return dt(locale, "role.cashier");
  if (role === "manager") return dt(locale, "role.manager");
  return dt(locale, "role.owner");
}

export function App() {
  const api = window.marketpro;
  const scanRef = useRef<HTMLInputElement>(null);
  const tenderRef = useRef<HTMLInputElement>(null);
  const scanner = useMemo(() => new HidKeyboardWedgeScanner(), []);
  const [locale, setLocale] = useState<Locale>("hy");
  const [tab, setTab] = useState<Tab>("pos");
  const [user, setUser] = useState<UserRecord | null>(null);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [queues, setQueues] = useState<HeldQueueRecord[]>([]);
  const [slot, setSlot] = useState(1);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [query, setQuery] = useState("");
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [tenderInput, setTenderInput] = useState("");
  const [cashPart, setCashPart] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [payFailed, setPayFailed] = useState(false);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [hw, setHw] = useState<HardwareStatus | null>(null);
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [settings, setSettings] = useState<DesktopSettings | null>(null);
  const [shiftInfo, setShiftInfo] = useState<any>(null);
  const [gate, setGate] = useState<DesktopGate>("activate");
  const [showPinSwitch, setShowPinSwitch] = useState(false);
  const [printing, setPrinting] = useState<PaymentMethod | null>(null);
  const printingRef = useRef(false);

  const total = cartTotalAmd(cart);
  const tendered = parseTenderInput(tenderInput);
  const cashDue = cashDueForPayment(payment, total, cashPart);
  const tender = calculateCashTender(cashDue, tendered);
  const readoutLabel = tender.status === "short" ? dt(locale, "pay.remaining") : dt(locale, "pay.changeLive");
  const readoutAmount = tender.status === "short" ? tender.remainingAmd : tender.changeAmd;
  const readoutClass =
    tender.status === "short" ? "short" : tender.status === "change" || tender.status === "exact" ? "ok" : "neutral";

  const refreshCatalog = useCallback(async () => {
    setProducts(await api.listProducts());
    setQueues(await api.listQueues());
  }, [api]);

  const refreshStatus = useCallback(async () => {
    setSync(await api.getSyncStatus());
    setHw(await api.getHardwareStatus());
  }, [api]);

  const applySession = useCallback(async () => {
    const session = await api.getSession();
    setUser(session.user);
    setUsers(session.users);
    setLocale(session.settings.locale);
    setSettings(session.settings);
    setGate(session.gate);
    if (session.user && session.gate === "pos") {
      await refreshCatalog();
      const q1 = (await api.listQueues()).find((q) => q.slot === 1);
      if (q1) setCart(q1.items);
    }
    await refreshStatus();
  }, [api, refreshCatalog, refreshStatus]);

  useEffect(() => {
    void applySession();
  }, [applySession]);

  useEffect(() => {
    if (user && !visiblePosTabs(user.role).includes(tab)) setTab("pos");
  }, [tab, user]);

  useEffect(() => {
    const id = window.setInterval(() => void refreshStatus(), 5000);
    return () => window.clearInterval(id);
  }, [refreshStatus]);

  const persistCart = useCallback(
    async (next: CartLine[], nextSlot = slot) => {
      setCart(next);
      setSuccessNote((banner) => successBannerAfterCartChange(banner, next));
      await api.saveQueue(nextSlot, next);
      setQueues(await api.listQueues());
    },
    [api, slot]
  );

  const addProduct = useCallback(
    async (product: ProductRecord, qty = 1) => {
      const existing = cart.find((l) => l.productId === product.id && qty === 1 && !product.weightPlu);
      let next: CartLine[];
      if (existing && qty === 1) {
        next = cart.map((l) =>
          l.productId === product.id
            ? { ...l, qty: l.qty + 1, lineTotalAmd: lineTotalAmd(l.qty + 1, l.unitPriceAmd, l.discountPct) }
            : l
        );
      } else {
        next = [
          ...cart,
          {
            productId: product.id,
            sku: product.sku,
            nameHy: product.nameHy,
            nameRu: product.nameRu,
            adgCode: product.adgCode,
            dep: product.dep,
            unit: product.unit,
            qty,
            unitPriceAmd: product.salePriceAmd,
            discountPct: 0,
            lineTotalAmd: lineTotalAmd(qty, product.salePriceAmd, 0),
          },
        ];
      }
      await persistCart(next);
    },
    [cart, persistCart]
  );

  const handleScan = useCallback(
    async (barcode: string) => {
      const match = await api.scanBarcode(barcode);
      if (match) {
        await addProduct(match.product, match.qty);
        setQuery("");
        return;
      }
      const found = await api.searchProducts(barcode);
      if (found[0]) await addProduct(found[0], 1);
    },
    [addProduct, api]
  );

  useEffect(() => {
    scanner.setFocusTarget(() => scanRef.current);
    scanner.setGuard(() => ({
      gate,
      tab,
      modalOpen: showPinSwitch,
      activeElement: document.activeElement as HTMLElement | null,
    }));
    if (gate !== "pos" || tab !== "pos" || showPinSwitch) {
      scanner.stop();
      return;
    }
    scanner.start((code) => {
      void handleScan(code);
    });
    scanner.ensureFocus();
    return () => scanner.stop();
  }, [gate, handleScan, scanner, showPinSwitch, tab]);

  const switchQueue = async (nextSlot: number) => {
    await api.saveQueue(slot, cart);
    const loaded = (await api.listQueues()).find((q) => q.slot === nextSlot);
    setSlot(nextSlot);
    const nextCart = loaded?.items ?? [];
    setCart(nextCart);
    setSuccessNote((banner) => successBannerAfterCartChange(banner, nextCart));
    setQueues(await api.listQueues());
  };

  const checkout = async (method: PaymentMethod = payment) => {
    // повторное нажатие во время печати отправило бы второй чек на ту же корзину
    if (printingRef.current || cart.length === 0) return;
    setError(null);
    setSuccessNote(null);
    try {
      if ((method === "cash" || method === "mixed") && tender.status === "short" && method === payment) {
        setError(dt(locale, "error.payment"));
        setPayFailed(false);
        return;
      }
      printingRef.current = true;
      setPrinting(method);
      const cashAmd = method === "cash" ? total : method === "mixed" ? cashDue : 0;
      const cardAmd = total - cashAmd;
      const result = await api.checkoutSale({
        items: cart,
        paymentMethod: method,
        cashAmd,
        cardAmd,
        tenderedAmd: method === "cash" || method === "mixed" ? effectiveTenderedAmd(tendered, cashDue) : 0,
      });
      if (!result.fiscal?.rseq || !result.fiscal.crn || !result.fiscal.fiscal) {
        throw new Error("HDM_MISSING_FISCAL");
      }
      await persistCart(cartAfterFiscalCheckout(cart, "confirmed"));
      await refreshCatalog();
      setTenderInput("");
      setCashPart(0);
      setPayment("cash");
      setPayFailed(false);
      setSuccessNote(
        `${result.changeAmd > 0 ? `${dt(locale, "pay.changeLive")}: ${formatAmdAmount(result.changeAmd)} ֏. ` : ""}${dt(locale, "pay.successReady")} · ${dt(locale, "status.hdm")} ${result.fiscal.crn} · #${result.fiscal.rseq}`
      );
      scanRef.current?.focus();
    } catch (err) {
      setCart(cartAfterFiscalCheckout(cart, "failed"));
      setPayFailed(true);
      setSuccessNote(null);
      setError(
        localizeCheckoutError(err instanceof Error ? err.message : String(err), {
          hdmNotConfigured: dt(locale, "error.hdmNotConfigured"),
          hdmMissingFiscal: dt(locale, "error.hdmMissingFiscal"),
          failedPrefix: dt(locale, "pay.failed"),
          cashRejected: dt(locale, "error.hdmCashRejected"),
        })
      );
    } finally {
      printingRef.current = false;
      setPrinting(null);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (gate !== "pos") return;
      const yielded = shouldYieldKeyboard({
        gate,
        tab,
        modalOpen: showPinSwitch,
        activeElement: document.activeElement as HTMLElement | null,
        eventTarget: e.target as HTMLElement | null,
      });
      if (e.key === "F2" && !yielded) {
        e.preventDefault();
        scanRef.current?.focus();
      } else if (e.key === "F4" && !yielded) {
        e.preventDefault();
        const next = slot === 9 ? 1 : slot + 1;
        void switchQueue(next);
      } else if (e.key === "Escape") {
        if (showPinSwitch) setShowPinSwitch(false);
        else if (!yielded) void persistCart([]);
      } else if (e.key === "Enter" && tab === "pos" && !showPinSwitch) {
        const target = e.target as HTMLElement;
        if (yielded) return;
        if (target?.id === "barcode-input" && query.trim()) return;
        e.preventDefault();
        void checkout();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const visibleProducts = products.filter((p) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      p.sku.toLowerCase().includes(q) ||
      p.nameHy.toLowerCase().includes(q) ||
      p.nameRu.toLowerCase().includes(q) ||
      p.barcodes.some((b) => b.includes(q))
    );
  });

  const setQty = (idx: number, value: number) => {
    const qty = Math.max(0.001, Number(value.toFixed(3)));
    void persistCart(cart.map((l, i) => (i === idx ? { ...l, qty, lineTotalAmd: lineTotalAmd(qty, l.unitPriceAmd, l.discountPct) } : l)));
  };

  const canReturn = user ? hasPermission(user.role, "pos_return") : false;
  const canStock = user ? hasPermission(user.role, "stock") : false;
  const canCost = user ? hasPermission(user.role, "cost_view") : false;
  const canShiftAdmin = user ? hasPermission(user.role, "shift_admin") : false;

  if (gate === "activate") {
    return (
      <ActivateScreen
        locale={locale}
        onLocale={setLocale}
        defaultUrl={settings?.cloudUrl || "https://marketpro.am"}
        onActivated={applySession}
      />
    );
  }

  if (gate === "pin" || gate === "set-pin") {
    return (
      <PinScreen
        locale={locale}
        onLocale={setLocale}
        users={users}
        mode={gate === "set-pin" ? "set" : "unlock"}
        onUnlocked={applySession}
        onUnbind={async () => {
          await api.unbindAccount();
          await applySession();
        }}
      />
    );
  }

  return (
    <div className="app">
      <UpdateBanner locale={locale} />
      <header className="topbar">
        <div className="brand">
          {dt(locale, "app.title")}
          <small>{dt(locale, "pos.salesTitle")}</small>
        </div>
        <div className="chips">
          <span className="chip"><i className={`dot ${hw?.hdm === "ready" ? "ok" : ""}`} />{dt(locale, "status.hdm")}</span>
          <span className="chip"><i className={`dot ${hw?.scanner === "ready" ? "ok" : ""}`} />{dt(locale, "status.scanner")}</span>
          <span className="chip"><i className={`dot ${hw?.scales === "ready" ? "ok" : hw?.scales === "simulation" ? "sim" : ""}`} />{dt(locale, "status.scales")}</span>
          <span className="chip"><i className={`dot ${hw?.printer === "ready" ? "ok" : hw?.printer === "simulation" ? "sim" : ""}`} />{dt(locale, "status.printer")}</span>
          <button className="chip" title={dt(locale, "status.syncNow")} onClick={() => void api.syncNow().then(setSync)}>
            <i className={`dot ${sync?.online ? "ok" : ""}`} />
            {sync?.online ? dt(locale, "status.online") : dt(locale, "status.offline")}
            {(sync?.pendingOutboxCount ?? 0) > 0 ? ` · ${dt(locale, "status.pending")} ${sync?.pendingOutboxCount}` : ""}
          </button>
        </div>
        <div className="spacer" />
        <LanguageToggle locale={locale} onChange={setLocale} />
        <button className="userbox" title={dt(locale, "user.switch")} onClick={() => setShowPinSwitch(true)}>
          <b>{user ? (locale === "hy" ? user.nameHy : user.nameRu) : dt(locale, "user.login")}</b>
          <span>{user ? roleLabel(locale, user.role) : dt(locale, "user.switch")}</span>
        </button>
        <button className="ghost" onClick={() => void api.logout().then(() => applySession())}>{dt(locale, "user.logout")}</button>
      </header>
      <nav className="sidenav">
          {([
            ["pos", "tab.pos"],
            ["receipts", "tab.receipts"],
            ["shift", "tab.shift"],
            ["products", "tab.products"],
            ["hardware", "tab.hardware"],
          ] as const)
            .filter(([id]) => visiblePosTabs(user?.role).includes(id))
            .map(([id, key]) => (
            <button key={id} className={`side-item ${tab === id ? "active" : ""}`} onClick={() => {
              setTab(id);
              if (id === "receipts") void api.listReceipts().then(setReceipts);
              if (id === "shift") void api.getShift().then(setShiftInfo);
              if (id === "hardware") void api.getSettings().then(setSettings);
            }}><TabIcon id={id} /><span>{dt(locale, key)}</span></button>
          ))}
      </nav>

      {tab === "pos" && (
        <div className="pos">
          <section className="panel">
            <div className="queues">
              {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
                <button key={n} className={slot === n ? "active" : ""} onClick={() => void switchQueue(n)}>
                  {n}{(queues.find((q) => q.slot === n)?.items.length ?? 0) > 0 ? "•" : ""}
                </button>
              ))}
              <span className="hint">{dt(locale, "hotkeys.hint")}</span>
            </div>
            <div className="searchrow">
              <input
                id="barcode-input"
                ref={scanRef}
                value={query}
                placeholder={dt(locale, "pos.scanPlaceholder")}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && query.trim()) {
                    e.preventDefault();
                    void handleScan(query.trim());
                  }
                }}
              />
              <button className="ghost" onClick={() => void api.readScaleWeight().then((w) => {
                // вес добавляем только с устойчивых весов и только для выбранного кассиром весового товара
                if (!w.stable || !(w.weightKg > 0)) return;
                const needle = query.trim().toLowerCase();
                const weighedProducts = products.filter((p) => p.weightPlu);
                const weighed = needle
                  ? weighedProducts.find((p) =>
                      [p.nameHy, p.nameRu, p.sku, p.weightPlu ?? "", ...p.barcodes].some((value) => value.toLowerCase().includes(needle))
                    )
                  : weighedProducts.length === 1
                    ? weighedProducts[0]
                    : undefined;
                if (weighed) void addProduct(weighed, w.weightKg);
              })}>{dt(locale, "scan.readScales")}</button>
            </div>
            <div className="cart-scroll">
              <table className="cart">
                <thead>
                  <tr>
                    <th>{dt(locale, "cart.product")}</th>
                    <th>{dt(locale, "products.adg")}</th>
                    <th>{dt(locale, "cart.qty")}</th>
                    <th>{dt(locale, "cart.discount")}</th>
                    <th className="num">{dt(locale, "pay.total")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {cart.length === 0 && (
                    <tr><td colSpan={6} className="cart-empty">{dt(locale, "cart.empty")}</td></tr>
                  )}
                  {cart.map((line, idx) => (
                    <tr key={`${line.productId}-${idx}`}>
                      <td className="cart-name"><b>{locale === "hy" ? line.nameHy : line.nameRu}</b><span>{formatAmdAmount(line.unitPriceAmd)} ֏ / {line.unit}</span></td>
                      <td><span className="badge">{line.adgCode}</span></td>
                      <td>
                        <div className="stepper">
                          <button aria-label="−" onClick={() => setQty(idx, line.qty - (line.unit === "կգ" ? 0.1 : 1))}>−</button>
                          <b>{line.qty}</b>
                          <button aria-label="+" onClick={() => setQty(idx, line.qty + (line.unit === "կգ" ? 0.1 : 1))}>+</button>
                        </div>
                      </td>
                      <td>
                        <input
                          className="discount"
                          type="number"
                          value={line.discountPct}
                          onChange={(e) => {
                            const discountPct = Math.max(0, Number(e.target.value) || 0);
                            void persistCart(cart.map((l, i) => i === idx ? { ...l, discountPct, lineTotalAmd: lineTotalAmd(l.qty, l.unitPriceAmd, discountPct) } : l));
                          }}
                        />
                      </td>
                      <td className="num cart-sum">{formatAmdAmount(line.lineTotalAmd)} ֏</td>
                      <td><button className="icon-btn" title={dt(locale, "cart.remove")} aria-label={dt(locale, "cart.remove")} onClick={() => void persistCart(cart.filter((_, i) => i !== idx))}>×</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="section-label">{dt(locale, "pos.quickTiles")}</div>
            {filterQuickTileProducts(products).length === 0 ? (
              <p className="hint">{dt(locale, "pos.quickTilesEmpty")}</p>
            ) : (
              <div className="tiles">
                {filterQuickTileProducts(visibleProducts).map((p) => (
                  <button key={p.id} className="tile" onClick={() => void addProduct(p, 1)}>
                    <b>{productName(locale, p)}</b>
                    <span>{formatAmdAmount(p.salePriceAmd)} ֏</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="panel">
            {successNote && <div className="success-banner">{successNote}</div>}
            {error && (
              <div className="pay-fail-banner">
                <div className="error">{error}</div>
                {payFailed && cart.length > 0 ? (
                  <div className="row">
                    <button className="primary" onClick={() => void checkout()}>{dt(locale, "pay.retry")}</button>
                    <button
                      onClick={() => {
                        setPayment("cash");
                        setPayFailed(false);
                        setError(null);
                        tenderRef.current?.focus();
                      }}
                    >
                      {dt(locale, "pay.switchCash")}
                    </button>
                  </div>
                ) : null}
              </div>
            )}
            <div className="total"><span>{dt(locale, "pay.total")}</span><strong>{formatAmdAmount(total)} ֏</strong></div>
            <div className="paygrid">
              <button className={payment === "cash" ? "tab active" : "tab"} onClick={() => { setPayment("cash"); setError(null); setPayFailed(false); }}>{dt(locale, "pos.cash")}</button>
              <button className={payment === "card" ? "tab active" : "tab"} onClick={() => { setPayment("card"); setError(null); setPayFailed(false); }}>{dt(locale, "pos.card")}</button>
              <button className={payment === "mixed" ? "tab active" : "tab"} onClick={() => { setPayment("mixed"); setError(null); setPayFailed(false); }}>{dt(locale, "pos.mixed")}</button>
            </div>
            {payment === "mixed" && (
              <label className="muted">{dt(locale, "pay.cashPart")}
                <input
                  className="tender-input"
                  inputMode="numeric"
                  value={cashPart || ""}
                  onChange={(e) => setCashPart(parseTenderInput(e.target.value))}
                />
              </label>
            )}
            <div className="tender-panel">
              <label className="tender-field">
                {dt(locale, "pay.tendered")}
                <input
                  ref={tenderRef}
                  id="tendered-input"
                  className="tender-input"
                  inputMode="numeric"
                  autoComplete="off"
                  value={tenderInput}
                  onChange={(e) => setTenderInput(e.target.value.replace(/\D/g, "").slice(0, 9))}
                />
              </label>
              <div className={`change-readout ${readoutClass}`} aria-live="polite">
                <span>{readoutLabel}</span>
                <strong>{formatAmdAmount(readoutAmount)} ֏</strong>
              </div>
            </div>
            <div className="notes">
              {AMD_BANKNOTES.map((n) => (
                <button key={n} onClick={() => setTenderInput(String(addBanknote(tendered, n) || ""))}>+{formatAmdAmount(n)}</button>
              ))}
              <button onClick={() => setTenderInput(cashDue > 0 ? String(cashDue) : "")}>{dt(locale, "pay.exact")}</button>
              <button onClick={() => setTenderInput("")}>{dt(locale, "pay.clearTender")}</button>
            </div>
            <div className="numpad">
              {NUMPAD_KEYS.map((k) => (
                <button key={k} onClick={() => {
                  setTenderInput((prev) => applyTenderKey(prev, k));
                  tenderRef.current?.focus();
                }}>{k}</button>
              ))}
            </div>
            <button className="primary pay-now" disabled={cart.length === 0 || printing !== null} onClick={() => void checkout()}>{dt(locale, "pay.printHdm")}</button>
          </section>
        </div>
      )}

      {tab === "receipts" && (
        <ReceiptsView locale={locale} receipts={receipts} canReturn={canReturn} onReload={() => api.listReceipts().then(setReceipts)} />
      )}
      {tab === "shift" && (
        <ShiftView locale={locale} info={shiftInfo} canAdmin={canShiftAdmin} onReload={() => api.getShift().then(setShiftInfo)} />
      )}
      {tab === "products" && (
        <ProductsView locale={locale} products={products} canStock={canStock} canCost={canCost} onReload={refreshCatalog} />
      )}
      {tab === "hardware" && settings && canShiftAdmin && (
        <HardwareView locale={locale} settings={settings} onSaved={setSettings} />
      )}
      {tab === "hardware" && !canShiftAdmin && (
        <div className="view error">{dt(locale, "error.forbidden")}</div>
      )}

      {printing && (
        <div className="modal" role="alertdialog" aria-live="assertive">
          <div className="printing">
            <i className="spinner" />
            <h2>{printing === "cash" ? dt(locale, "pay.printing") : dt(locale, "pay.printingCard")}</h2>
            <strong>{formatAmdAmount(total)} ֏</strong>
          </div>
        </div>
      )}

      {showPinSwitch && (
        <div className="modal" data-focus-lock="true">
          <PinScreen
            locale={locale}
            onLocale={setLocale}
            users={users}
            mode="unlock"
            onUnlocked={async () => {
              setShowPinSwitch(false);
              await applySession();
            }}
            onUnbind={async () => {
              await api.unbindAccount();
              setShowPinSwitch(false);
              await applySession();
            }}
          />
        </div>
      )}
    </div>
  );
}

const TAB_ICON_PATHS: Record<string, string> = {
  pos: "M3 4h2l2.4 10.2a1 1 0 0 0 1 .8h8.7a1 1 0 0 0 1-.8L20 8H6.2M9 20a1 1 0 1 0 0-.01M17 20a1 1 0 1 0 0-.01",
  receipts: "M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6",
  shift: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  products: "M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM12 12l8-4.5M12 12v9M12 12L4 7.5",
  hardware: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 12h2m12 0h2M12 4v2m0 12v2M6.3 6.3l1.4 1.4m8.6 8.6 1.4 1.4m0-11.4-1.4 1.4M7.7 16.3l-1.4 1.4",
};

function TabIcon({ id }: { id: string }) {
  return (
    <svg className="side-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TAB_ICON_PATHS[id] ?? ""} />
    </svg>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Действие с ՀԴՄ: пока оно идёт, повторное нажатие ничего не отправляет, а отказ виден на экране. */
function useDeviceAction(locale: Locale): { busy: boolean; error: string; run: (action: () => Promise<unknown>) => Promise<boolean> } {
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
      const text = err instanceof Error ? err.message : String(err);
      setError(text.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, "") || dt(locale, "error.generic"));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function ReceiptsView({ locale, receipts, canReturn, onReload }: { locale: Locale; receipts: ReceiptRecord[]; canReturn: boolean; onReload: () => void }) {
  const [selected, setSelected] = useState<ReceiptRecord | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [msg, setMsg] = useState("");
  const { busy, error, run } = useDeviceAction(locale);
  const items = selected?.items.map((i) => ({ rpid: i.rpid, quantity: qty[i.rpid] ?? 0 })).filter((i) => i.quantity > 0) ?? [];
  return (
    <div className="view">
      <div className="page-head"><h2>{dt(locale, "tab.receipts")}</h2></div>
      {receipts.length === 0 && <div className="empty">{dt(locale, "receipts.empty")}</div>}
      {receipts.length > 0 && (
        <table className="data">
          <thead>
            <tr>
              <th>{dt(locale, "receipts.date")}</th>
              <th>{dt(locale, "receipts.items")}</th>
              <th>{dt(locale, "status.hdm")}</th>
              <th className="num">{dt(locale, "pos.cash")}</th>
              <th className="num">{dt(locale, "pos.card")}</th>
              <th className="num">{dt(locale, "pay.total")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {receipts.map((r) => (
              <tr key={r.id}>
                <td className="nowrap">
                  <span className={r.type === "sale" ? "tag" : "tag warn"}>{r.type === "sale" ? dt(locale, "receipts.sale") : dt(locale, "receipts.return")}</span> {formatDate(r.createdAt)}
                </td>
                <td>{r.items.map((i) => `${i.productName} × ${i.qty}`).join(", ")}</td>
                <td className="muted nowrap">{r.hdmCrn} / {r.hdmRseq}</td>
                <td className="num">{formatAmdAmount(r.cashAmd)}</td>
                <td className="num">{formatAmdAmount(r.cardAmd)}</td>
                <td className="num"><b>{formatAmdAmount(r.totalAmd)} ֏</b></td>
                <td className="num">
                  {canReturn && r.type === "sale" && (
                    <button onClick={() => { setSelected(r); setMsg(""); setQty(Object.fromEntries(r.items.map((i) => [i.rpid, i.qty]))); }}>{dt(locale, "pos.return")}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {selected && canReturn && (
        <div className="modal" onClick={() => !busy && setSelected(null)}>
          <div className="card" onClick={(e) => e.stopPropagation()}>
            <div className="page-head">
              <h2>{dt(locale, "receipts.return")} · {selected.hdmCrn} / {selected.hdmRseq}</h2>
              <button className="icon-btn" aria-label={dt(locale, "products.cancel")} disabled={busy} onClick={() => setSelected(null)}>×</button>
            </div>
            <p className="hint">{dt(locale, "receipts.qtyReturn")}</p>
            {selected.items.map((item) => (
              <div className="return-row" key={item.id}>
                <span><b>{item.productName}</b> <span className="muted">{formatAmdAmount(item.unitPriceAmd)} ֏ / {item.unit}</span></span>
                <input type="number" min={0} max={item.qty} step={item.unit === "կգ" ? 0.001 : 1} value={qty[item.rpid] ?? 0} onChange={(e) => setQty({ ...qty, [item.rpid]: Math.min(item.qty, Math.max(0, Number(e.target.value) || 0)) })} />
                <span className="muted">/ {item.qty}</span>
              </div>
            ))}
            {error && <div className="error">{error}</div>}
            {msg && <pre className="spy-log">{msg}</pre>}
            <div className="row end">
              <button disabled={busy} onClick={() => void run(async () => setMsg(JSON.stringify(await window.marketpro.lookupReturn(selected.hdmCrn ?? "", String(selected.hdmRseq ?? "")), null, 1)))}>{dt(locale, "receipts.lookup")}</button>
              <button
                className="accent"
                disabled={busy || items.length === 0}
                onClick={() => void run(() => window.marketpro.commitReturn({ originalReceiptId: selected.id, items })).then((ok) => { if (ok) { setSelected(null); onReload(); } })}
              >
                {busy ? dt(locale, "pay.printing") : dt(locale, "receipts.returnAction")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ShiftView({ locale, info, canAdmin, onReload }: { locale: Locale; info: any; canAdmin: boolean; onReload: () => void }) {
  const [amount, setAmount] = useState(1000);
  const [opening, setOpening] = useState(20000);
  const [closing, setClosing] = useState(0);
  const { busy, error, run } = useDeviceAction(locale);
  const act = (action: () => Promise<unknown>) => void run(action).then((ok) => { if (ok) onReload(); });
  const open = Boolean(info?.shift);
  return (
    <div className="view">
      <div className="page-head">
        <h2>{dt(locale, "tab.shift")}</h2>
        <span className={open ? "tag ok" : "tag warn"}>{open ? `${dt(locale, "shift.statusOpen")} · ${formatDate(info.shift.openedAt)}` : dt(locale, "shift.statusClosed")}</span>
      </div>
      {error && <div className="pay-fail-banner error">{error}</div>}
      {info?.totals && (
        <div className="stat-cards wide">
          <div className="stat-card"><span>{dt(locale, "shift.sales")}</span><strong>{formatAmdAmount(info.totals.salesAmd)} ֏</strong></div>
          <div className="stat-card"><span>{dt(locale, "shift.returns")}</span><strong>{formatAmdAmount(info.totals.returnsAmd)} ֏</strong></div>
          <div className="stat-card"><span>{dt(locale, "shift.openingCash")}</span><strong>{formatAmdAmount(info.shift?.openingCashAmd ?? 0)} ֏</strong></div>
        </div>
      )}
      <div className="cards">
        {!open && (
          <section className="block">
            <h3>{dt(locale, "shift.open")}</h3>
            <p className="hint">{dt(locale, "pay.needShift")}</p>
            <label>{dt(locale, "shift.openingCash")}<input type="number" value={opening} onChange={(e) => setOpening(Number(e.target.value) || 0)} /></label>
            <button className="accent" disabled={busy} onClick={() => act(() => window.marketpro.openShift(opening))}>{dt(locale, "shift.open")}</button>
          </section>
        )}
        {open && (
          <section className="block">
            <h3>{dt(locale, "shift.cashIn")} / {dt(locale, "shift.cashOut")}</h3>
            <label>{dt(locale, "shift.amount")}<input type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value) || 0)} /></label>
            <div className="row">
              <button disabled={busy || amount <= 0} onClick={() => act(() => window.marketpro.cashOp(true, amount, "in"))}>{dt(locale, "pos.cashIn")}</button>
              <button disabled={busy || amount <= 0} onClick={() => act(() => window.marketpro.cashOp(false, amount, "out"))}>{dt(locale, "pos.cashOut")}</button>
            </div>
          </section>
        )}
        {open && (
          <section className="block">
            <h3>{dt(locale, "pos.xReport")}</h3>
            <p className="hint">{dt(locale, "shift.xHint")}</p>
            <button disabled={busy} onClick={() => act(() => window.marketpro.printXReport())}>{dt(locale, "pos.xReport")}</button>
          </section>
        )}
        {canAdmin && open && (
          <section className="block">
            <h3>{dt(locale, "shift.close")}</h3>
            <p className="hint">{dt(locale, "shift.zHint")}</p>
            <label>{dt(locale, "shift.closingCash")}<input type="number" value={closing} onChange={(e) => setClosing(Number(e.target.value) || 0)} /></label>
            <button className="accent" disabled={busy} onClick={() => act(() => window.marketpro.closeShift(closing))}>{dt(locale, "shift.close")} / {dt(locale, "pos.zReport")}</button>
          </section>
        )}
      </div>
    </div>
  );
}

function ProductsView({ locale, products, canStock, canCost, onReload }: { locale: Locale; products: ProductRecord[]; canStock: boolean; canCost: boolean; onReload: () => Promise<void> }) {
  const emptyForm = { id: "", sku: "", nameHy: "", nameRu: "", adgCode: "", salePriceAmd: 100, costPriceAmd: 50, stockQty: 0, barcodes: "", unit: "հատ", dep: 1, isQuickTile: false };
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(false);
  const [armed, setArmed] = useState("");
  const [search, setSearch] = useState("");
  const { busy, error, run } = useDeviceAction(locale);
  const needle = search.trim().toLowerCase();
  const shown = needle ? products.filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(needle)) : products;
  const close = () => { setEditing(false); setForm(emptyForm); setCatalogHits([]); setClassifierHits([]); };
  const [catalogHits, setCatalogHits] = useState<Array<{ barcode: string; nameHy: string; nameRu: string; unit: string; atgCode: string; defaultQuickTile: boolean }>>([]);
  const [classifierHits, setClassifierHits] = useState<Array<{ code: string; nameHy: string; nameRu: string }>>([]);
  const [searchAllVerticals, setSearchAllVerticals] = useState(false);

  async function lookupCatalog(value: string, searchAll = searchAllVerticals) {
    if (value.trim().length < 2) {
      setCatalogHits([]);
      return;
    }
    setCatalogHits(await window.marketpro.searchMasterCatalog(value.trim(), searchAll));
  }

  const totalUnits = products.reduce((sum, p) => sum + (p.stockQty > 0 ? p.stockQty : 0), 0);
  const outOfStock = products.filter((p) => p.stockQty <= 0).length;

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h2>{dt(locale, "products.pageTitle")}</h2>
          <span className="muted">{dt(locale, "products.pageSub")}</span>
        </div>
        <div className="stat-cards">
          <div className="stat-card"><span>{dt(locale, "products.statTotal")}</span><strong>{products.length}</strong></div>
          <div className="stat-card"><span>{dt(locale, "products.statUnits")}</span><strong>{formatAmdAmount(Math.round(totalUnits))}</strong></div>
          <div className={`stat-card ${outOfStock > 0 ? "warn" : ""}`}><span>{dt(locale, "products.statOut")}</span><strong>{outOfStock}</strong></div>
        </div>
      </div>
      <div className="searchrow">
        <input value={search} placeholder={dt(locale, "products.search")} aria-label={dt(locale, "products.search")} onChange={(e) => setSearch(e.target.value)} />
        {canStock && <button className="accent" onClick={() => setEditing(true)}>+ {dt(locale, "products.add")}</button>}
      </div>
      {shown.length === 0 && <div className="empty">{dt(locale, "products.notFound")}</div>}
      {shown.length > 0 && (
        <table className="data">
          <thead>
            <tr>
              <th>{dt(locale, "cart.product")}</th>
              <th>{dt(locale, "products.adg")}</th>
              <th className="num">{dt(locale, "products.price")}</th>
              {canCost && <th className="num">{dt(locale, "products.cost")}</th>}
              <th className="num">{dt(locale, "products.stock")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id}>
                <td className="cart-name"><b>{productName(locale, p)}</b><span>{p.sku}{p.barcodes[0] ? ` · ${p.barcodes[0]}` : ""}{p.isQuickTile ? " · ★" : ""}</span></td>
                <td><span className="badge">{p.adgCode}</span></td>
                <td className="num"><b>{formatAmdAmount(p.salePriceAmd)} ֏</b></td>
                {canCost && <td className="num muted">{p.costPriceAmd == null ? "—" : `${formatAmdAmount(p.costPriceAmd)} ֏`}</td>}
                <td className="num"><span className={p.stockQty <= 0 ? "tag bad" : "tag"}>{p.stockQty} {p.unit}</span></td>
                <td className="actions">
                  <button onClick={() => void window.marketpro.printPriceTag(p.id)}>{dt(locale, "products.printTag")}</button>
                  {canStock && <button title={dt(locale, "products.receive")} onClick={() => void window.marketpro.receiveStock(p.id, 1).then(() => onReload())}>+1</button>}
                  {canStock && (
                    <button
                      onClick={() => {
                        setForm({
                          id: p.id,
                          sku: p.sku,
                          nameHy: p.nameHy,
                          nameRu: p.nameRu,
                          adgCode: p.adgCode,
                          salePriceAmd: p.salePriceAmd,
                          costPriceAmd: p.costPriceAmd ?? 0,
                          stockQty: p.stockQty,
                          barcodes: p.barcodes.join(", "),
                          unit: p.unit,
                          dep: p.dep,
                          isQuickTile: p.isQuickTile,
                        });
                        setEditing(true);
                      }}
                    >
                      {dt(locale, "products.edit")}
                    </button>
                  )}
                  {canStock && (
                    <button
                      className={armed === p.id ? "danger" : ""}
                      onBlur={() => setArmed("")}
                      onClick={() => {
                        if (armed !== p.id) return setArmed(p.id);
                        setArmed("");
                        void window.marketpro.deleteProduct(p.id).then(() => onReload());
                      }}
                    >
                      {armed === p.id ? dt(locale, "products.deleteSure") : dt(locale, "products.delete")}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {canStock && editing && (
        <div className="modal side" onClick={close}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="page-head">
              <h2>{form.id ? dt(locale, "products.edit") : dt(locale, "products.add")}</h2>
              <button className="icon-btn" aria-label={dt(locale, "products.cancel")} onClick={close}>×</button>
            </div>
            <div className="drawer-body">
              <div className="formgrid">
          <label>{dt(locale, "products.sku")}<input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} /></label>
          <label>{dt(locale, "products.unit")}<input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></label>
          <label>{dt(locale, "products.nameHy")}<input value={form.nameHy} onChange={(e) => { const nameHy = e.target.value; setForm({ ...form, nameHy }); void lookupCatalog(nameHy); }} /></label>
          <label>{dt(locale, "products.nameRu")}<input value={form.nameRu} onChange={(e) => { const nameRu = e.target.value; setForm({ ...form, nameRu }); void lookupCatalog(nameRu); }} /></label>
          <label>{dt(locale, "products.adg")}<input value={form.adgCode} onChange={(e) => {
            const adgCode = e.target.value;
            setForm({ ...form, adgCode });
            void window.marketpro.searchClassifiers(adgCode).then(setClassifierHits);
          }} /></label>
          <label>{dt(locale, "products.price")}<input type="number" value={form.salePriceAmd} onChange={(e) => setForm({ ...form, salePriceAmd: Number(e.target.value) })} /></label>
          {canCost && <label>{dt(locale, "products.cost")}<input type="number" value={form.costPriceAmd} onChange={(e) => setForm({ ...form, costPriceAmd: Number(e.target.value) })} /></label>}
          <label>{dt(locale, "products.barcodes")}<input value={form.barcodes} onChange={(e) => {
            const barcodes = e.target.value;
            const list = barcodes.split(",").map((s) => s.trim()).filter(Boolean);
            setForm({ ...form, barcodes, isQuickTile: form.id ? form.isQuickTile : suggestQuickTile(list) });
            void lookupCatalog(list[0] ?? barcodes);
          }} /></label>
          <button
            type="button"
            className="ghost"
            title={dt(locale, "products.internalBarcodeHint")}
            onClick={() => {
              const existing = form.barcodes.split(",").map((s) => s.trim()).filter(Boolean);
              if (existing.length > 0) return;
              setForm({ ...form, barcodes: generateInternalBarcode() });
            }}
          >
            {dt(locale, "products.internalBarcode")}
          </button>
          <label className="check">
            <input type="checkbox" checked={form.isQuickTile} onChange={(e) => setForm({ ...form, isQuickTile: e.target.checked })} /> {dt(locale, "products.quickTile")}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={searchAllVerticals}
              onChange={(e) => {
                setSearchAllVerticals(e.target.checked);
                void lookupCatalog(form.nameHy || form.barcodes, e.target.checked);
              }}
            />{" "}
            {dt(locale, "products.searchAllVerticals")}
          </label>
              </div>
              <div className="hits">
            {catalogHits.map((hit) => (
              <button key={`${hit.barcode}-${hit.nameHy}`} type="button" onClick={() => {
                const barcodes = hit.barcode ? [hit.barcode] : [];
                setForm({
                  ...form,
                  nameHy: hit.nameHy,
                  nameRu: hit.nameRu,
                  unit: hit.unit,
                  adgCode: hit.atgCode,
                  sku: form.sku || hit.barcode || hit.nameHy,
                  barcodes: hit.barcode,
                  isQuickTile: hit.defaultQuickTile || suggestQuickTile(barcodes),
                });
                setCatalogHits([]);
              }}>
                {hit.barcode ? `${hit.barcode} · ` : ""}{locale === "hy" ? hit.nameHy : hit.nameRu} · {hit.atgCode}
              </button>
            ))}
            {classifierHits.map((hit) => (
              <button key={hit.code} type="button" onClick={() => setForm({ ...form, adgCode: hit.code })}>
                {hit.code} · {locale === "hy" ? hit.nameHy : hit.nameRu}
              </button>
            ))}
              </div>
            </div>
            {error && <div className="error">{error}</div>}
            <div className="row end">
              <button onClick={close}>{dt(locale, "products.cancel")}</button>
              <button
                className="accent"
                disabled={busy}
                onClick={() => void run(async () => {
                  await window.marketpro.saveProduct({
                    ...form,
                    id: form.id || undefined,
                    barcodes: form.barcodes.split(",").map((s) => s.trim()).filter(Boolean),
                  });
                  await onReload();
                }).then((ok) => { if (ok) close(); })}
              >
                {dt(locale, "products.save")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function hdmTestMessage(locale: Locale, result: HdmTestResult): string {
  if (result.code === "ok") {
    return result.detail && result.detail !== "ok" ? `${dt(locale, "hw.testOk")} · ${result.detail}` : dt(locale, "hw.testOk");
  }
  if (result.code === "simulation") return dt(locale, "hw.testSimulation");
  if (result.code === "empty_host") return dt(locale, "hw.testEmptyIp");
  if (result.code === "timeout") return dt(locale, "hw.testTimeout");
  // причина показывается кассиру и в поддержке: код ошибки ՀԴՄ или сообщение сети (пароль и токены сюда не попадают)
  const reason = result.detail.trim().slice(0, 160);
  const codeMatch = /response code (\d+)/.exec(reason);
  const stepMatch = /^(LIST|LOGIN|TIME):/.exec(reason);
  if (codeMatch) {
    const key = `hdm.err.${codeMatch[1]}` as Parameters<typeof dt>[1];
    const known = dt(locale, key);
    if (known) return `${dt(locale, "hw.testFail")} · ${stepMatch ? `[${stepMatch[1]}] ` : ""}${codeMatch[1]}. ${known}`;
  }
  return reason ? `${dt(locale, "hw.testFail")} · ${reason}` : dt(locale, "hw.testFail");
}

function HardwareView({ locale, settings, onSaved }: { locale: Locale; settings: DesktopSettings; onSaved: (s: DesktopSettings) => void }) {
  const [form, setForm] = useState(settings);
  const [reveal, setReveal] = useState(false);
  const [saved, setSaved] = useState(false);
  const [network, setNetwork] = useState<LocalNetworkInfo | null>(null);
  const [copiedIp, setCopiedIp] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [discovered, setDiscovered] = useState<HdmDiscoverHit[] | null>(null);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<HdmTestResult | null>(null);

  useEffect(() => {
    void window.marketpro.getLocalNetworkInfo().then(setNetwork).catch(() => setNetwork({ interfaces: [], suggestedHdmHost: "192.168.1.100" }));
  }, []);

  const hostPlaceholder = network?.suggestedHdmHost || "192.168.1.100";

  async function copyIp(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopiedIp(address);
      window.setTimeout(() => setCopiedIp((current) => (current === address ? null : current)), 1600);
    } catch {
      setCopiedIp(null);
    }
  }

  async function discover() {
    setScanning(true);
    setDiscoverError(null);
    setDiscovered(null);
    try {
      const hits = await window.marketpro.discoverHdm(form.hdmPort || 1025);
      setDiscovered(hits);
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : dt(locale, "error.generic"));
      setDiscovered([]);
    } finally {
      setScanning(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.marketpro.testHdm({ host: form.hdmHost, port: form.hdmPort });
      setTestResult(result);
    } catch {
      setTestResult({ ok: false, code: "error", detail: "" });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="view">
      <div className="page-head"><h2>{dt(locale, "tab.hardware")}</h2></div>
      <div className="settings">
        <section className="block span2">
          <h3>{dt(locale, "hw.sectionHdm")}</h3>
          <p className="hint">{dt(locale, "hw.hdmCredsHint")}</p>
      <div className="hdm-connect-row">
        <label>{dt(locale, "hw.host")}
          <input
            value={form.hdmHost}
            placeholder={hostPlaceholder}
            onChange={(e) => setForm({ ...form, hdmHost: e.target.value })}
          />
        </label>
        <label>{dt(locale, "hw.port")}
          <input type="number" value={form.hdmPort} onChange={(e) => setForm({ ...form, hdmPort: Number(e.target.value) })} />
        </label>
        <button type="button" className="discover-btn" disabled={scanning} onClick={() => void discover()}>
          {scanning ? dt(locale, "hw.scanning") : dt(locale, "hw.discover")}
        </button>
      </div>
      {scanning && <p className="hint">{dt(locale, "hw.scanning")}</p>}
      {discovered && discovered.length > 0 && (
        <div className="hdm-discover-hits">
          <span className="muted">{dt(locale, "hw.discoverFound")}</span>
          {discovered.map((hit) => (
            <button
              type="button"
              className="chip hdm-hit"
              key={`${hit.ip}:${hit.port}`}
              onClick={() => setForm({ ...form, hdmHost: hit.ip, hdmPort: hit.port })}
            >
              {hit.ip}:{hit.port} · {hit.latencyMs} ms
            </button>
          ))}
        </div>
      )}
      {discovered && discovered.length === 0 && !scanning && (
        <p className="hint">{discoverError ?? dt(locale, "hw.discoverNone")}</p>
      )}
          <div className="formgrid three">
            <label>{dt(locale, "hw.password")}<input type={reveal ? "text" : "password"} autoComplete="off" value={form.hdmPassword} onChange={(e) => setForm({ ...form, hdmPassword: e.target.value })} /></label>
            <label>{dt(locale, "hw.cashier")}<input type="number" value={form.hdmCashier} onChange={(e) => setForm({ ...form, hdmCashier: Number(e.target.value) })} /></label>
            <label>{dt(locale, "hw.pin")}<input type={reveal ? "text" : "password"} autoComplete="off" value={form.hdmPin} onChange={(e) => setForm({ ...form, hdmPin: e.target.value })} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} /> {dt(locale, "hw.reveal")}</label>
        <fieldset className="mode-fieldset">
          <legend>{dt(locale, "hw.useExtPos")}</legend>
          <label>
            <input type="radio" name="useExtPOS" checked={!form.useExtPOS} onChange={() => setForm({ ...form, useExtPOS: false })} />
            {dt(locale, "hw.useExtPosBuiltin")}
          </label>
          <label>
            <input type="radio" name="useExtPOS" checked={form.useExtPOS} onChange={() => setForm({ ...form, useExtPOS: true })} />
            {dt(locale, "hw.useExtPosExternal")}
          </label>
          <p className="hint">{dt(locale, "hw.useExtPosHelp")}</p>
        </fieldset>
          <div className="row">
            <button disabled={testing} onClick={() => void testConnection()}>{testing ? dt(locale, "hw.testing") : dt(locale, "hw.test")}</button>
            {testResult && (
              <span className={`hdm-test-badge ${testResult.ok ? "ok" : "fail"}`}>
                {testResult.ok ? "✓" : "!"} {hdmTestMessage(locale, testResult)}
              </span>
            )}
          </div>
        </section>
      <section className="block">
        <h3>{dt(locale, "hw.pcIpTitle")}</h3>
        {network && network.interfaces.length === 0 && <p className="hint">{dt(locale, "hw.pcIpNone")}</p>}
        <div className="pc-ip-list">
          {(network?.interfaces ?? []).map((iface) => (
            <div className="pc-ip-row" key={`${iface.name}:${iface.address}`}>
              <div>
                <strong>{iface.address}</strong>
                <span className="muted"> · {dt(locale, "hw.iface")} {iface.name} · {iface.cidr}</span>
              </div>
              <button type="button" onClick={() => void copyIp(iface.address)}>
                {copiedIp === iface.address ? dt(locale, "hw.copied") : dt(locale, "hw.copy")}
              </button>
            </div>
          ))}
        </div>
        <p className="hint">{dt(locale, "hw.pcIpHint")}</p>
      </section>
        <UpdateSettingsCard locale={locale} />
        <section className="block">
          <h3>{dt(locale, "hw.sectionDevices")}</h3>
          <div className="formgrid">
            <label>{dt(locale, "hw.scalesPort")}<input value={form.scalesComPort} onChange={(e) => setForm({ ...form, scalesComPort: e.target.value })} /></label>
            <label>{dt(locale, "hw.printerHost")}<input value={form.printerHost} onChange={(e) => setForm({ ...form, printerHost: e.target.value })} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={form.scalesSimulation} onChange={(e) => setForm({ ...form, scalesSimulation: e.target.checked })} /> {dt(locale, "status.scales")}: {dt(locale, "hw.simulation")}</label>
          <label className="check"><input type="checkbox" checked={form.printerSimulation} onChange={(e) => setForm({ ...form, printerSimulation: e.target.checked })} /> {dt(locale, "status.printer")}: {dt(locale, "hw.simulation")}</label>
        </section>
        <section className="block">
          <h3>{dt(locale, "hw.sectionService")}</h3>
        <details className="auto-fields">
          <summary>{dt(locale, "hw.autoFields")}</summary>
          <p className="hint">{dt(locale, "hw.autoFieldsHint")}</p>
          <label>{dt(locale, "hw.cloudUrl")}<input value={form.cloudUrl} onChange={(e) => setForm({ ...form, cloudUrl: e.target.value })} /></label>
          <label>{dt(locale, "hw.token")}<input value={form.apiToken} onChange={(e) => setForm({ ...form, apiToken: e.target.value })} /></label>
          <label>{dt(locale, "hw.deviceId")}<input readOnly value={form.deviceId} /></label>
          <label>{dt(locale, "hw.storePublicId")}<input readOnly value={form.storePublicId} /></label>
          <label>{dt(locale, "hw.branchId")}<input value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} /></label>
          <label>{dt(locale, "hw.terminalToken")}<input value={form.terminalToken} onChange={(e) => setForm({ ...form, terminalToken: e.target.value })} /></label>
          <label>{dt(locale, "hw.terminalPublicId")}<input readOnly value={form.terminalPublicId} /></label>
        </details>
          <details className="auto-fields">
            <summary>{dt(locale, "hw.sectionDiag")}</summary>
        <div>
          <label className="check"><input type="checkbox" checked={Boolean(form.cashViaPartial)} onChange={(e) => setForm({ ...form, cashViaPartial: e.target.checked })} /> {dt(locale, "hw.cashPartial")}</label>
          <p className="hint">{dt(locale, "hw.cashPartialHelp")}</p>
        </div>
            <HdmSpyCard locale={locale} />
          </details>
        </section>
      </div>
      <div className="savebar">
        <button className="accent" onClick={() => void window.marketpro.saveSettings(form).then((next) => { onSaved(next); setSaved(true); window.setTimeout(() => setSaved(false), 2500); })}>{dt(locale, "hw.save")}</button>
        {saved && <span className="tag ok">{dt(locale, "hw.saved")}</span>}
      </div>
    </div>
  );
}
