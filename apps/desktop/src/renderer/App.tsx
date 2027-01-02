import { AccessBanner, AccessClosed } from "./AccessPanel";
import { UpdateBanner, UpdateSettingsCard, VersionLine } from "./UpdateBanner";
import { HdmTestCard } from "./HdmTestCard";
import { PendingReceipt } from "./PendingReceipt";
import { ProblemsView } from "./ProblemsView";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AMD_BANKNOTES,
  LABEL_SIZES,
  addBanknote,
  applyTenderKey,
  calculateCashTender,
  cashDueForPayment,
  effectiveTenderedAmd,
  filterQuickTileProducts,
  findByTillCode,
  findTyped,
  formatAmdAmount,
  cartStockNote,
  hasPermission,
  isInternalBarcode,
  isMeasured,
  isMixedSplit,
  emarkTail,
  missingMarks,
  needsEmark,
  parseEmark,
  parseTenderInput,
  placeMark,
  plainBarcode,
  pressedAt,
  roundMoney,
  type Locale,
  type Role,
  salesAllowed,
  searchGoods,
  tillCodeOf,
  trimMarks,
  verifyGtin,
  applyDiscounts,
  cardByCode,
  discountName,
  promoOverCard,
  NO_DISCOUNTS,
  NO_ORDERS,
  orderPaid,
  sumMoney,
  type CustomerCard,
  type Discounts,
  type ShopOrder,
  type TillOrders,
} from "@marketpro/shared";
import { HidKeyboardWedgeScanner, listenForScans } from "../devices/scanner";
import { cartTotalAmd, lineTotalAmd } from "../shared/money";
import { isBarcodeInput, isEditableElement, shouldYieldKeyboard } from "../shared/focus-guard";
import { cartAfterFiscalCheckout, localizeCheckoutError, successBannerAfterCartChange } from "../shared/pos-checkout";
import { visiblePosTabs, type PosTab, canOpenCabinet } from "../shared/session-state";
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
  PendingFiscal,
  ProductRecord,
  ReceiptRecord,
  SyncStatus,
  UserRecord,
} from "../shared/types";
import { ActivateScreen, PinScreen } from "./AuthScreens";
import { LanguageToggle } from "./LanguageToggle";
import { dt, unitLabel, type DesktopI18nKey } from "./i18n";
import { CartRow } from "./CartRow";
import { Icon, type IconName } from "./Icon";
import { EMPTY_PRODUCT, ProductDrawer, productToForm, type ProductForm } from "./ProductDrawer";
import { CameraButton, CameraScan, onPhone } from "./Camera";
import { HelpButton } from "./HelpPanel";
import { LowStock, stockLeft, type StockAlerts } from "./LowStock";
import { ReceiveView } from "./ReceiveView";
import { SectionList, SectionRow, useSections } from "./Sections";
import { TaxCard } from "./TaxCard";
import { ThemeToggle } from "./ThemeToggle";
import { CodeList } from "./CodeList";
import { CustomerPicker } from "./CustomerPicker";
import { DebtPay } from "./DebtPay";
import { Orders } from "./Orders";
import { ReadyGoods } from "./ReadyGoods";
import { Weigh } from "./Weigh";
import { DeviceSalesCard } from "./DeviceSalesCard";
import { DevicesCard } from "./DevicesCard";
import { printSlip, printTags } from "./slips";
import { savePref, savedMenuMini } from "./prefs";
import { ShiftView, type ShiftInfo } from "./ShiftView";
import { deviceErrorText, useDeviceAction } from "./useDeviceAction";
import { hdmErrorCode, hdmErrorText } from "@marketpro/hdm-protocol";

/** Человек не успевает нажать Enter так быстро после последней цифры. */
const SCANNER_ENTER_MS = 200;

const NUMPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"] as const;

const QUEUE_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** Больше плиток на экран не помещается, дальше быстрее найти товар поиском. */
const GOODS_SHOWN = 60;
/** Сканер печатает знак за 5–50 мс, человек медленнее. */
const SEARCH_PAUSE_MS = 120;
const ROWS_FIRST = 100;
const ROWS_NEXT = 300;

const TABS: Record<PosTab, { label: DesktopI18nKey; icon: IconName }> = {
  pos: { label: "tab.pos", icon: "pos" },
  receipts: { label: "nav.receipts", icon: "receipts" },
  shift: { label: "tab.shift", icon: "shifts" },
  products: { label: "tab.products", icon: "products" },
  problems: { label: "tab.problems", icon: "alert" },
  hardware: { label: "nav.hardware", icon: "settings" },
};

const PAY_METHODS = [
  { id: "cash", label: "pos.cash", icon: "cash" },
  { id: "card", label: "pos.card", icon: "card" },
  { id: "mixed", label: "pay.mixed", icon: "mixed" },
  { id: "credit", label: "cr.method", icon: "calendar" },
] as const;

const HDM_STATE = {
  ready: { dot: "ok", label: "hdm.ready" },
  idle: { dot: "wait", label: "hdm.idle" },
  offline: { dot: "", label: "hdm.offline" },
  missing: { dot: "", label: "hdm.missing" },
} as const;

function productName(locale: Locale, p: { nameHy: string; nameRu: string }): string {
  return locale === "hy" ? p.nameHy : p.nameRu;
}

function roleLabel(locale: Locale, role: Role): string {
  if (role === "cashier") return dt(locale, "role.cashier");
  if (role === "warehouse") return dt(locale, "role.warehouse");
  if (role === "manager") return dt(locale, "role.manager");
  return dt(locale, "role.owner");
}

/** Чья карта стоит в отложенном чеке. */
const cardOf = (discounts: Discounts, lines: CartLine[]): CustomerCard | null => discounts.customers.find((c) => c.id === lines.find((l) => l.cardId)?.cardId) ?? null;

export function App() {
  const api = window.marketpro;
  const scanRef = useRef<HTMLInputElement>(null);
  const tenderRef = useRef<HTMLInputElement>(null);
  const scanner = useMemo(() => new HidKeyboardWedgeScanner(), []);
  const [locale, showLocale] = useState<Locale>("hy");
  // язык выбирает любой, кто стоит за кассой, и он остаётся после входа и перезапуска
  const setLocale = (next: Locale) => {
    showLocale(next);
    void api.saveLocale(next);
  };
  const [tab, setTab] = useState<PosTab>("pos");
  const [user, setUser] = useState<UserRecord | null>(null);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [alerts, setAlerts] = useState<StockAlerts>(new Map());
  const [queues, setQueues] = useState<HeldQueueRecord[]>([]);
  const [slot, setSlot] = useState(1);
  const [cart, showCart] = useState<CartLine[]>([]);
  /** Чек на этот миг. На медленном телефоне два скана приходят раньше, чем экран обновится: второй не должен затереть первый. */
  const cartNow = useRef(cart);
  const setCart = useCallback((lines: CartLine[]) => {
    cartNow.current = lines;
    showCart(lines);
  }, []);
  const [query, setQuery] = useState("");
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [tenderInput, setTenderInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [payFailed, setPayFailed] = useState(false);
  /** Телефон: оплата открывается поверх чека, на компьютере она всегда рядом. */
  const [payOpen, setPayOpen] = useState(false);
  const [camera, setCamera] = useState(false);
  const [lastScan, setLastScan] = useState("");
  /** Клавиатура телефона появляется, только когда человек сам нажал на поле поиска. */
  const [typing, setTyping] = useState(false);
  const [successNote, setSuccessNote] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [hw, setHw] = useState<HardwareStatus | null>(null);
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [settings, setSettings] = useState<DesktopSettings | null>(null);
  const [shiftInfo, setShiftInfo] = useState<any>(null);
  const [shiftOpen, setShiftOpen] = useState(true);
  const [menuMini, setMenuMini] = useState(savedMenuMini);
  const [gate, setGate] = useState<DesktopGate>("activate");
  const [showPinSwitch, setShowPinSwitch] = useState(false);
  const [printing, setPrinting] = useState<PaymentMethod | null>(null);
  const printingRef = useRef(false);
  /** Чеки, про которые ՀԴՄ не успел ответить, и открыт ли вопрос про первый из них. */
  const [unsure, setUnsure] = useState<PendingFiscal[]>([]);
  const [asking, setAsking] = useState(false);
  /** Кассир нажал «Оплатить», а коды маркировки считаны не у всех упаковок. */
  const [marksAsked, setMarksAsked] = useState(false);
  /** Незнакомый код на кассе: карточка нового товара и код маркировки, с которым он пойдёт в чек. */
  const [newGoods, setNewGoods] = useState<{ form: ProductForm; mark?: string } | null>(null);
  const lastCharAt = useRef(0);
  const oddCode = useRef("");

  const [orders, setOrders] = useState<TillOrders>(NO_ORDERS);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const total = cartTotalAmd(cart);
  /** Выдаём заказ: его аванс уже заплачен, остаётся разница. */
  const orderId = cart.find((line) => line.orderId)?.orderId;
  const order = orders.list.find((o) => o.id === orderId);
  const prepaid = order ? orderPaid(order) : 0;
  const due = Math.max(0, roundMoney(total - prepaid));
  const tendered = parseTenderInput(tenderInput);
  // в смешанной оплате введённая сумма и есть наличная часть, остальное идёт на карту
  const cashDue = cashDueForPayment(payment, due, tendered);
  const cardDue = roundMoney(due - cashDue);
  const mixedReady = isMixedSplit(due, tendered);
  const tender = calculateCashTender(cashDue, tendered);
  const readoutLabel = payment === "credit" ? dt(locale, "cr.method") : payment === "mixed" ? dt(locale, "pay.byCard") : tender.status === "short" ? dt(locale, "pay.remaining") : dt(locale, "pay.changeLive");
  const readoutAmount = payment === "mixed" || payment === "credit" ? cardDue : tender.status === "short" ? tender.remainingAmd : tender.changeAmd;
  const readoutClass =
    payment === "credit" ? "short" : payment === "mixed" ? (mixedReady ? "ok" : "neutral") : tender.status === "short" ? "short" : tender.status === "change" || tender.status === "exact" ? "ok" : "neutral";

  const unmarked = cart.filter((line) => needsEmark(line) && missingMarks(line) > 0);
  /** Весовой товар, у которого ещё не вписан вес или сумма. */
  const [weighing, setWeighing] = useState<{ product: ProductRecord; note?: string } | null>(null);
  /** Открыт «Список кодов». */
  const [codesOpen, setCodesOpen] = useState(false);
  const [discounts, setDiscounts] = useState<Discounts>(NO_DISCOUNTS);
  /** Покупатель с картой в открытом чеке. */
  const [customer, setCustomer] = useState<CustomerCard | null>(null);
  const [pickingCard, setPickingCard] = useState(false);
  const [payingDebt, setPayingDebt] = useState(false);
  const creditLimit = customer?.creditLimitAmd ?? 0;
  const debt = customer ? (orders.debts[customer.id] ?? 0) : 0;
  useEffect(() => {
    if (payment === "credit" && creditLimit <= 0) setPayment("cash");
  }, [creditLimit, payment]);
  const busyScreen = showPinSwitch || asking || newGoods !== null || weighing !== null || codesOpen || pickingCard || ordersOpen || payingDebt;

  const canSell = user ? hasPermission(user.role, "pos") : false;
  const cabinetAction = useDeviceAction(locale);

  const loadAlerts = useCallback(async () => {
    const rows = await api.stockAlerts().catch(() => []);
    setAlerts(new Map(rows.map(({ productId, ...alert }) => [productId, alert])));
  }, [api]);

  const refreshCatalog = useCallback(async () => {
    setProducts(await api.listProducts());
    void loadAlerts();
    if (canSell) {
      setQueues(await api.listQueues());
      // прежний объект, если ничего не изменилось: открытый чек зря не пересчитывается
      const next = await api.discounts();
      setDiscounts((now) => (now.version === next.version && now.customers.length === next.customers.length ? now : next));
      setOrders(await api.orders());
    }
  }, [api, canSell, loadAlerts]);

  const refreshStatus = useCallback(async () => {
    setSync(await api.getSyncStatus());
    setHw(await api.getHardwareStatus());
    if (canSell) setShiftOpen(Boolean((await api.getShift() as { shift: unknown }).shift));
  }, [api, canSell]);

  const loadUnsure = useCallback(
    async (ask = false) => {
      if (!canSell) return setUnsure([]);
      const list = await api.listPendingFiscal().catch(() => []);
      setUnsure(list);
      if (ask && list.length > 0) setAsking(true);
    },
    [api, canSell]
  );

  const applySession = useCallback(async () => {
    const session = await api.getSession();
    setUser(session.user);
    setUsers(session.users);
    showLocale(session.settings.locale);
    setSettings(session.settings);
    setGate(session.gate);
    setShiftOpen(Boolean(session.shift));
    if (session.user && session.gate === "pos") {
      setProducts(await api.listProducts());
      void loadAlerts();
      // очереди есть только у тех, кто продаёт; кладовщик работает без них
      if (hasPermission(session.user.role, "pos")) {
        const list = await api.listQueues();
        setQueues(list);
        const q1 = list.find((q) => q.slot === 1);
        const known = await api.discounts();
        setDiscounts(known);
        setOrders(await api.orders());
        if (q1) {
          setCart(q1.items);
          setCustomer(cardOf(known, q1.items));
        }
      }
    }
    await refreshStatus();
  }, [api, loadAlerts, refreshStatus]);

  useEffect(() => {
    void applySession();
  }, [applySession]);

  // чек пробили на самом аппарате: остатки уже другие, а кассир видит, какой чек пришёл
  useEffect(
    () =>
      api.onDeviceSales(({ added, left }) => {
        void refreshCatalog();
        setSuccessNote(
          [
            ...added.map((row) => dt(locale, "ds.news").replace("{n}", String(row.rseq)).replace("{sum}", formatAmdAmount(row.totalAmd))),
            ...left.map((rseq) => dt(locale, "ds.newsLeft").replace("{n}", String(rseq))),
          ].join(" ")
        );
      }),
    [api, locale, refreshCatalog]
  );

  useEffect(() => {
    const tabs = visiblePosTabs(user?.role);
    if (tabs[0] && !tabs.includes(tab)) setTab(tabs[0]);
  }, [tab, user]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void refreshStatus();
      void loadUnsure();
      // владелец сменил роль или убрал сотрудника в кабинете: экран сразу становится таким, как положено
      if (user) void api.getSession().then((now) => { if (now.user?.id !== user.id || now.user.role !== user.role) void applySession(); });
    }, 5000);
    return () => window.clearInterval(id);
  }, [api, applySession, loadUnsure, refreshStatus, user]);

  // подсказка про сумму уходит, как только кассир её исправил
  useEffect(() => {
    if (!payFailed) setError(null);
  }, [tenderInput]);

  // остатки и товары, пришедшие из кабинета, видны сразу после сверки
  useEffect(() => {
    if (gate === "pos" && user && sync?.lastSyncAt) void refreshCatalog();
  }, [gate, refreshCatalog, sync?.lastSyncAt, user]);

  // программу закрыли, не дождавшись ответа ՀԴՄ: вопрос ждёт кассира при входе
  useEffect(() => {
    if (gate === "pos" && canSell) void loadUnsure(true);
  }, [canSell, gate, loadUnsure]);

  const persistCart = useCallback(
    async (lines: CartLine[], card: CustomerCard | null = customer) => {
      const byId = new Map(products.map((p) => [p.id, p]));
      // скидки по правилам и карте ставятся здесь: это единственное место, через которое меняется чек
      const next = applyDiscounts(lines, { discounts, card, goods: (id) => byId.get(id) ?? lines.find((l) => l.productId === id), now: Date.now() }).map(({ cardId: _old, ...line }, i) => {
        // опт закончился (убрали карту или количество): возвращаем розничную цену
        const retail = lines[i]!.wholesaleAmd === undefined ? line.unitPriceAmd : (byId.get(line.productId)?.salePriceAmd ?? line.unitPriceAmd);
        const unitPriceAmd = line.wholesaleAmd ?? retail;
        return { ...line, unitPriceAmd, lineTotalAmd: lineTotalAmd(line.qty, unitPriceAmd, line.discountPct), ...(card ? { cardId: card.id } : {}) };
      });
      setCart(next);
      setSuccessNote((banner) => successBannerAfterCartChange(banner, next));
      await api.saveQueue(slot, next);
      setQueues(await api.listQueues());
    },
    [api, customer, discounts, products, slot]
  );

  const pickCustomer = (card: CustomerCard | null) => {
    setPickingCard(false);
    setCustomer(card);
    setError(null);
    if (card) {
      setLastScan(`${card.name} · ${card.wholesale ? dt(locale, "wh.tag") : `${card.pct} %`}`);
      setDiscounts((now) => (now.customers.some((c) => c.id === card.id) ? now : { ...now, customers: [...now.customers, card] }));
    }
    void persistCart(cartNow.current, card);
  };

  // владелец изменил скидки, пока чек открыт: кассир видит новую сумму до оплаты
  useEffect(() => {
    if (cartNow.current.length > 0 && !printingRef.current) void persistCart(cartNow.current);
  }, [discounts]);

  const addProduct = useCallback(
    async (product: ProductRecord, qty = 1, mark?: string) => {
      const cart = cartNow.current;
      const place = mark ? placeMark(cart, product.id, mark) : null;
      if (place === "duplicate") return;
      const existing = cart.find((l) => l.productId === product.id && qty === 1 && !product.weightPlu);
      let next: CartLine[];
      if (mark && place && place !== "new") {
        next = cart.map((l, i) => {
          if (i !== place.index) return l;
          const count = place.grow ? l.qty + 1 : l.qty;
          return { ...l, qty: count, marks: [...(l.marks ?? []), mark], marked: true, lineTotalAmd: lineTotalAmd(count, l.unitPriceAmd, l.discountPct) };
        });
      } else if (existing && qty === 1 && !mark) {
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
            ...(mark ? { marks: [mark] } : {}),
            ...(mark || product.marked ? { marked: true } : {}),
          },
        ];
      }
      await persistCart(next);
    },
    [persistCart]
  );

  /** Выбор товара пальцем, по названию или коду: объявлен ниже, вместе с весами. */
  const pickRef = useRef<(product: ProductRecord) => void>(() => undefined);
  const handleScan = useCallback(
    async (barcode: string) => {
      // пока печатается чек, корзина закрыта: после печати она очистится вместе с новым товаром
      if (printingRef.current) return setQuery("");
      setCodesOpen(false);
      const match = await api.scanBarcode(barcode);
      if (!payFailed) setError(null);
      if (match) {
        setQuery("");
        const refused = match.markSoldAt
          ? `${dt(locale, "emark.sold")} ${productName(locale, match.product)} …${emarkTail(match.mark!)}, ${formatDate(match.markSoldAt)}`
          : match.mark && cartNow.current.some((line) => line.marks?.includes(match.mark!))
            ? `${dt(locale, "emark.inCart")} ${productName(locale, match.product)} …${emarkTail(match.mark)}`
            : null;
        if (refused) {
          setPayFailed(false);
          setLastScan(refused);
          setError(refused);
          return;
        }
        // свой штрихкод магазина на весовом товаре веса не содержит
        if (!match.isWeight && !match.mark && isMeasured(match.product.unit) && isInternalBarcode(plainBarcode(barcode))) pickRef.current(match.product);
        else await addProduct(match.product, match.qty, match.mark);
        setLastScan(`${productName(locale, match.product)} · ${formatAmdAmount(match.product.salePriceAmd)} ֏`);
        return;
      }
      const mark = parseEmark(barcode)?.code;
      const code = plainBarcode(barcode);
      // короткий код товара важнее: иначе вместо товара в чек попал бы покупатель с таким же номером
      const card = mark || findByTillCode(code, products).length > 0 ? undefined : cardByCode(discounts.customers, barcode) ?? cardByCode(discounts.customers, code);
      if (card) {
        setQuery("");
        return pickCustomer(card);
      }
      // штрихкод обязан совпасть целиком: поиск по части кода положил бы в чек чужой товар
      const isCode = /^\d{8,}$/.test(code);
      const again = oddCode.current === code;
      oddCode.current = "";
      const found = isCode ? products.filter((p) => p.sku === code) : findTyped(code, products);
      // подошло несколько: выбирает кассир, они уже показаны под чеком
      if (found.length > 1) setQuery(code);
      else if (found[0] && !mark) {
        setQuery("");
        pickRef.current(found[0]);
      } else if (found[0]) await addProduct(found[0], 1, mark);
      else if (isCode && !again && !verifyGtin(code)) {
        // контрольная цифра не сошлась: беспроводной сканер после сна теряет начало кода. Тот же код второй раз значит, что он такой и есть
        oddCode.current = code;
        setQuery("");
        setPayFailed(false);
        setLastScan(`${dt(locale, "products.oddCode")} ${code}`);
        setError(`${dt(locale, "products.oddCode")} ${code}`);
      } else if (isCode && user && hasPermission(user.role, "stock")) {
        // товара ещё нет: карточка открывается сразу, название, фирма и ԱՏԳ подставятся из базы, остаётся цена
        setQuery("");
        setCamera(false);
        setLastScan("");
        setNewGoods({ form: { ...EMPTY_PRODUCT, barcodes: code }, mark });
      } else {
        const missing = /^\d{1,5}$/.test(code) ? dt(locale, "codes.missing").replace("{code}", code) : `${dt(locale, "products.notFound")} ${code}`;
        setPayFailed(false);
        setLastScan(missing);
        setError(missing);
        // код в поле поиска спрятал бы все товары; набранное вручную название остаётся для правки
        if (isCode) setQuery("");
      }
    },
    [addProduct, api, discounts, locale, payFailed, products, user]
  );

  // добавленный товар всегда на виду, даже когда чек длиннее экрана
  const cartRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cartRef.current) cartRef.current.scrollTop = cartRef.current.scrollHeight;
  }, [cart.length]);

  const latestScan = useRef(handleScan);
  latestScan.current = handleScan;
  useEffect(() => {
    scanner.setFocusTarget(() => scanRef.current);
    scanner.setGuard(() => ({
      gate,
      tab,
      modalOpen: busyScreen,
      activeElement: document.activeElement as HTMLElement | null,
    }));
    if (gate !== "pos" || tab !== "pos" || busyScreen) {
      scanner.stop();
      return;
    }
    // обработчик берём свежий, а прослушивание не перезапускаем: товары и корзина меняются и посреди скана, и код терял бы начало
    scanner.start((code) => void latestScan.current(code));
    scanner.ensureFocus();
    return () => scanner.stop();
  }, [busyScreen, gate, scanner, tab]);

  // скан, пока курсор в поле суммы или скидки: товар добавляется, а набранное число остаётся прежним
  useEffect(() => {
    if (gate !== "pos" || tab !== "pos" || busyScreen) return;
    return listenForScans(
      (code) => {
        (document.activeElement as HTMLElement | null)?.blur();
        scanRef.current?.focus();
        // поле вернуло прежнее число, корзина пересчитана: добавляем товар уже в неё
        window.setTimeout(() => void latestScan.current(code), 0);
      },
      () => printingRef.current || !isEditableElement(document.activeElement) || isBarcodeInput(document.activeElement)
    );
  }, [busyScreen, gate, tab]);

  const switchQueue = async (nextSlot: number) => {
    await api.saveQueue(slot, cartNow.current);
    const loaded = (await api.listQueues()).find((q) => q.slot === nextSlot);
    setSlot(nextSlot);
    const nextCart = loaded?.items ?? [];
    setCart(nextCart);
    setCustomer(cardOf(discounts, nextCart));
    setSuccessNote((banner) => successBannerAfterCartChange(banner, nextCart));
    setQueues(await api.listQueues());
  };

  /** Товары заказа ложатся в чек по ценам, о которых договорились. Открытый чек при этом уходит в очередь. */
  const giveOrder = async (o: ShopOrder) => {
    setOrdersOpen(false);
    setError(null);
    const held = (await api.listQueues()).find((q) => q.slot !== slot && q.items.some((line) => line.orderId === o.id));
    if (held) return switchQueue(held.slot);
    if (orderId === o.id) return;
    const lines = o.lines.flatMap((line): CartLine[] => {
      const product = products.find((p) => p.id === line.productId);
      if (!product) return [];
      const { sku, adgCode, dep, marked } = product;
      return [{ ...line, sku, adgCode, dep, lineTotalAmd: lineTotalAmd(line.qty, line.unitPriceAmd, line.discountPct), orderId: o.id, ...(line.discountPct > 0 ? { discountBy: "manual" } : {}), ...(marked ? { marked: true } : {}), ...(o.customerId ? { cardId: o.customerId } : {}) }];
    });
    const target = cart.length === 0 ? slot : freeSlot;
    if (lines.length < o.lines.length || target === undefined) return setError(dt(locale, target === undefined ? "co.cartBusy" : "error.productMissing"));
    if (target !== slot) await api.saveQueue(slot, cartNow.current);
    await api.saveQueue(target, lines);
    setSlot(target);
    setCart(lines);
    setCustomer(cardOf(discounts, lines));
    setTenderInput("");
    setSuccessNote(null);
    setQueues(await api.listQueues());
  };

  // введённая сумма у наличных и у смешанной оплаты значит разное, поэтому при смене способа она стирается
  const pickPayment = (method: PaymentMethod) => {
    if (method !== payment) setTenderInput("");
    setPayment(method);
    setError(null);
    setPayFailed(false);
  };

  const checkout = async (chosen: PaymentMethod = payment, withoutMarks = false) => {
    // аванс закрыл весь чек: платить нечем и незачем
    const method = (prepaid > 0 && due === 0) || (chosen === "credit" && cardDue === 0) ? "cash" : chosen;
    // повторное нажатие во время печати отправило бы второй чек на ту же корзину
    if (printingRef.current || cart.length === 0) return;
    // товар уже отсканирован, а на экране ещё старая сумма: платить по ней нельзя
    if (cartNow.current !== cart) return;
    setError(null);
    setSuccessNote(null);
    // забытый код виден до печати: после неё добавить его в чек уже нельзя
    if (unmarked.length > 0 && !withoutMarks) {
      setPayFailed(false);
      setMarksAsked(true);
      if (onPhone()) {
        setPayOpen(false);
        setCamera(true);
      }
      return;
    }
    setMarksAsked(false);
    // про чек на эту сумму ещё не решено, вышел ли он: сначала вопрос, потом новая печать
    if (unsure.some((job) => job.kind === "sale" && job.totalAmd === total)) return setAsking(true);
    try {
      if (method === "mixed" && !mixedReady) {
        setError(dt(locale, "error.mixedSplit"));
        setPayFailed(false);
        tenderRef.current?.focus();
        return;
      }
      if (method === "cash" && tender.status === "short" && method === payment) {
        setError(dt(locale, "error.payment"));
        setPayFailed(false);
        return;
      }
      printingRef.current = true;
      setPrinting(method);
      const cashAmd = method === "cash" ? due : method === "card" ? 0 : cashDue;
      const creditAmd = method === "credit" ? cardDue : 0;
      const cardAmd = roundMoney(due - cashAmd - creditAmd);
      const result = await api.checkoutSale({
        items: cart,
        paymentMethod: method,
        cashAmd,
        cardAmd,
        tenderedAmd: method === "cash" || method === "mixed" ? effectiveTenderedAmd(tendered, cashDue) : 0,
        customerId: customer?.id ?? null,
        orderId: orderId ?? null,
        ...(creditAmd > 0 ? { creditAmd } : {}),
      });
      if (!result.fiscal?.rseq || !result.fiscal.crn || !result.fiscal.fiscal) {
        throw new Error("HDM_MISSING_FISCAL");
      }
      // листок необязателен: чек на ՀԴՄ уже напечатан
      if (settings?.printerHost) void printSlip(locale, result).catch(() => undefined);
      await persistCart(cartAfterFiscalCheckout(cart, "confirmed"), null);
      setCustomer(null);
      await refreshCatalog();
      setTenderInput("");
      setPayment("cash");
      setPayFailed(false);
      setPayOpen(false);
      setSuccessNote(
        `${result.changeAmd > 0 ? `${dt(locale, "pay.changeLive")}: ${formatAmdAmount(result.changeAmd)} ֏. ` : ""}${dt(locale, "pay.successReady")} · ${dt(locale, "status.hdm")} ${result.fiscal.crn} · #${result.fiscal.rseq}`
      );
      scanRef.current?.focus();
    } catch (err) {
      await loadUnsure(true);
      setCart(cartAfterFiscalCheckout(cart, "failed"));
      setPayFailed(true);
      setSuccessNote(null);
      setError(
        localizeCheckoutError(err instanceof Error ? err.message : String(err), {
          hdmNotConfigured: dt(locale, "error.hdmNotConfigured"),
          hdmMissingFiscal: dt(locale, "error.hdmMissingFiscal"),
          failedPrefix: dt(locale, "pay.failed"),
          cashRejected: dt(locale, "error.hdmCashRejected"),
          mixedSplit: dt(locale, "error.mixedSplit"),
          shiftClosed: dt(locale, "pay.needShift"),
          describe: (message) => deviceErrorText(locale, message),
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
      if (e.key.length === 1) lastCharAt.current = pressedAt(e);
      const yielded = shouldYieldKeyboard({
        gate,
        tab,
        modalOpen: busyScreen,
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
        else if (weighing) setWeighing(null);
        else if (codesOpen) setCodesOpen(false);
        else if (pickingCard) setPickingCard(false);
        else if (ordersOpen || payingDebt) return; // окно заказов закрывают кнопкой: в нём может печататься чек
        else if (!yielded) {
          setCustomer(null);
          void persistCart([], null);
        }
      } else if (e.key === "Enter" && tab === "pos" && !busyScreen) {
        const target = e.target as HTMLElement;
        if (yielded) return;
        // Enter сразу за символами нажал сканер, а не кассир: чек не отправляем
        if (pressedAt(e) - lastCharAt.current < SCANNER_ENTER_MS) return;
        if (target?.id === "barcode-input" && query.trim()) return;
        e.preventDefault();
        void checkout();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // пока сканер печатает цифры, искать нечего: список под строкой появится, когда кассир остановится
  const [needle, setNeedle] = useState("");
  useEffect(() => {
    const text = query.trim().toLowerCase();
    if (!text) return setNeedle("");
    const id = window.setTimeout(() => setNeedle(text), SEARCH_PAUSE_MS);
    return () => window.clearTimeout(id);
  }, [query]);
  const quickGoods = useMemo(() => filterQuickTileProducts(products), [products]);
  const goods = useMemo(
    () =>
      needle
        ? searchGoods(needle, products).slice(0, GOODS_SHOWN)
        : quickGoods.length > 0
      ? quickGoods
      : products.slice(0, GOODS_SHOWN),
    [needle, products, quickGoods]
  );
  const heldSlots = new Set(queues.filter((q) => q.items.length > 0).map((q) => q.slot));
  const freeSlot = QUEUE_SLOTS.find((n) => n !== slot && !heldSlots.has(n));
  const openOrders = orders.list.filter((o) => o.status === "open").length;

  /** Весовой товар берёт вес с весов. Если они молчат, продажа не встаёт: кассир вписывает вес или сумму. */
  const weigh = async (product: ProductRecord | undefined) => {
    setError(null);
    if (!product) return setError(dt(locale, "scales.choose"));
    const byHand = (note: string) => setWeighing({ product, note });
    try {
      const { weightKg, stable } = await api.readScaleWeight();
      if (!stable) return byHand(dt(locale, "scales.wait"));
      if (!(weightKg > 0)) return byHand(dt(locale, "scales.empty"));
      setWeighing(null);
      await addProduct(product, weightKg);
    } catch (err) {
      byHand(deviceErrorText(locale, err instanceof Error ? err.message : String(err)));
    }
  };
  const hasScales = Boolean(settings?.scalesComPort);
  const byWeight = (product: ProductRecord) => product.unit === "կգ";
  const pickGood = (product: ProductRecord) => {
    if (hasScales && byWeight(product)) return void weigh(product);
    if (isMeasured(product.unit)) return setWeighing({ product });
    void addProduct(product, 1);
  };
  pickRef.current = pickGood;

  const setQty = (idx: number, value: number) => {
    const qty = Math.max(0.001, Number(value.toFixed(3)));
    void persistCart(cartNow.current.map((l, i) => (i === idx ? { ...l, qty, marks: trimMarks(l.marks, qty), lineTotalAmd: lineTotalAmd(qty, l.unitPriceAmd, l.discountPct) } : l)));
  };

  const removeMark = (idx: number, code: string) => void persistCart(cartNow.current.map((l, i) => (i === idx ? { ...l, marks: l.marks?.filter((mark) => mark !== code) } : l)));

  const maxDiscount = user?.role === "cashier" ? discounts.cashierMax : 100;
  const savedAmd = sumMoney(cart.map((l) => roundMoney(l.qty * l.unitPriceAmd) - l.lineTotalAmd));
  /** Пустое поле возвращает скидку по правилам. */
  const setDiscount = (idx: number, discountPct: number) =>
    void persistCart(cartNow.current.map((l, i) => (i === idx ? { ...l, discountPct, discountBy: discountPct > 0 ? "manual" : undefined } : l)));

  const lowNote = (line: CartLine) => {
    const product = products.find((p) => p.id === line.productId);
    const alert = product && cartStockNote({ stockQty: product.stockQty, qty: line.qty, alert: alerts.get(product.id) });
    return alert ? { text: stockLeft(locale, product, alert), out: alert.level === "out" } : null;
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
        linked={Boolean(settings?.boundEmail)}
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

  const openShift = () => void api.openShift(0).then(() => { setShiftOpen(true); setError(null); setPayFailed(false); }, (err: Error) => setError(deviceErrorText(locale, err.message)));
  const notes = (
    <>
      {successNote && <div className="success-banner">{successNote}</div>}
      {marksAsked && unmarked.length > 0 && (
        <div className="marks-banner" role="alert">
          <b>{dt(locale, "emark.missing")}</b>
          {unmarked.map((line) => <span key={line.productId}>{locale === "hy" ? line.nameHy : line.nameRu}: {line.marks?.length ?? 0}/{Math.ceil(line.qty)}</span>)}
          <span>{dt(locale, "emark.missingHelp")}</span>
          <button onClick={() => void checkout(payment, true)}>{dt(locale, "emark.sellWithout")}</button>
        </div>
      )}
      {error && (
        <div className="pay-fail-banner">
          <div className="error">{error}</div>
          {payFailed && cart.length > 0 ? (
            <div className="row">
              <button className="primary" onClick={() => void checkout()}>{dt(locale, "pay.retry")}</button>
              {payment === "cash" ? null : (
                <button onClick={() => { pickPayment("cash"); window.setTimeout(() => tenderRef.current?.focus(), 0); }}>{dt(locale, "pay.switchCash")}</button>
              )}
            </div>
          ) : null}
        </div>
      )}
    </>
  );
  const tabs = visiblePosTabs(user?.role);
  const openTab = (id: PosTab) => {
    setTab(id);
    if (id === "receipts") void api.listReceipts().then(setReceipts);
    if (id === "shift") void api.getShift().then(setShiftInfo);
    if (id === "hardware") void api.getSettings().then(setSettings);
  };
  const hdmState = HDM_STATE[hw?.hdm ?? "idle"];
  const pending = sync?.pendingOutboxCount ?? 0;
  const cabinet = !onPhone() && canOpenCabinet(user?.role);
  const openCabinet = () => cabinetAction.run(() => api.openCabinet());
  const access = sync?.access ?? null;
  // начатую смену касса дорабатывает, а новую не открывает, пока счёт не оплачен
  const locked = access?.state === "closed" && (!shiftOpen || !salesAllowed(access));

  return (
    // у кассира и кладовщика раздел один: меню не нужно, весь экран отдан работе
    <div className={`app ${tabs.length > 1 ? (menuMini ? "mini" : "") : "solo"}`}>
      <div className="banners">
        <UpdateBanner locale={locale} />
        {unsure.length > 0 && !asking && (
          <div className="update-banner warn">
            {dt(locale, "pending.open")}: {unsure.map((job) => `${formatAmdAmount(job.totalAmd)} ֏`).join(", ")} <button onClick={() => setAsking(true)}>{dt(locale, "pending.decide")}</button>
          </div>
        )}
        {locked ? null : <AccessBanner locale={locale} access={access} />}
        {cabinetAction.error ? <div className="update-banner warn">{cabinetAction.error}</div> : null}
        {sync?.notice && <div className="update-banner warn">{sync.notice} {dt(locale, "status.salesGoOn")}</div>}
      </div>
      {tabs.length > 1 && (
        <aside className="sidebar">
          <div className="brand"><span className="brand-mark">MP</span><span>{dt(locale, "app.title")}</span></div>
          <nav>
            {tabs.map((id) => (
              <button key={id} className={tab === id ? "active" : ""} aria-current={tab === id ? "page" : undefined} title={dt(locale, TABS[id].label)} onClick={() => openTab(id)}>
                <Icon name={TABS[id].icon} />
                <span>{dt(locale, TABS[id].label)}</span>
              </button>
            ))}
            {cabinet ? (
              <button className="apart" disabled={cabinetAction.busy} title={dt(locale, "cabinet.hint")} onClick={() => void openCabinet()}>
                <Icon name="reports" />
                <span>{dt(locale, "cabinet.open")}</span>
              </button>
            ) : null}
          </nav>
          <VersionLine locale={locale} />
        </aside>
      )}
      <div className="frame">
        <header className="app-top">
          {tabs.length > 1 ? (
            <button
              className="icon-btn"
              aria-expanded={!menuMini}
              title={dt(locale, menuMini ? "menu.expand" : "menu.collapse")}
              aria-label={dt(locale, menuMini ? "menu.expand" : "menu.collapse")}
              onClick={() => {
                savePref("mp_menu", menuMini ? "full" : "mini");
                setMenuMini(!menuMini);
              }}
            >
              <Icon name="menu" />
            </button>
          ) : (
            <span className="brand-mark">MP</span>
          )}
          <button className="app-user" title={dt(locale, "user.switch")} onClick={() => setShowPinSwitch(true)}>
            <b>{user ? (locale === "hy" ? user.nameHy : user.nameRu) : dt(locale, "user.login")}</b>
            {user ? <span>{roleLabel(locale, user.role)}</span> : null}
          </button>
          <button className="net" title={dt(locale, "status.syncNow")} onClick={() => void api.syncNow().then(setSync)}>
            <i className={`dot ${sync?.online ? "ok" : ""}`} />
            {sync?.online ? dt(locale, "status.online") : dt(locale, "status.offline")}
            {pending > 0 ? ` · ${dt(locale, "status.pending")} ${pending}` : ""}
          </button>
          {cabinet && tabs.length <= 1 ? (
            <button disabled={cabinetAction.busy} title={dt(locale, "cabinet.hint")} onClick={() => void openCabinet()}>
              <Icon name="reports" size={18} /> {dt(locale, "cabinet.open")}
            </button>
          ) : null}
          <HelpButton locale={locale} onClosed={() => scanRef.current?.focus()} />
          <ThemeToggle locale={locale} />
          <LanguageToggle locale={locale} onChange={setLocale} />
          <button className="icon-btn" title={dt(locale, "user.logout")} aria-label={dt(locale, "user.logout")} onClick={() => void api.logout().then(() => applySession())}>
            <Icon name="logout" />
          </button>
        </header>

      {tab === "pos" && locked && access ? <AccessClosed locale={locale} access={access} onStatus={setSync} /> : null}
      {tab === "pos" && canSell && !locked && (
        <div className={`till ${payOpen ? "paying" : ""}`}>
          <section className="till-main">
            {camera && <CameraScan locale={locale} message={lastScan} paused={printing !== null || payOpen || busyScreen} onScan={(code) => void handleScan(code)} onClose={() => setCamera(false)} />}
            <div className="phone-only">{notes}</div>
            <div className="till-bar">
              <label className="search-box">
                <Icon name="search" />
                <input
                  id="barcode-input"
                  ref={scanRef}
                  autoComplete="off"
                  inputMode={onPhone() && !typing ? "none" : "search"}
                  onPointerDown={() => setTyping(true)}
                  onBlur={() => setTyping(false)}
                  value={query}
                  placeholder={dt(locale, "pos.searchHint")}
                  aria-label={dt(locale, "pos.searchHint")}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && query.trim()) {
                      e.preventDefault();
                      e.stopPropagation();
                      void handleScan(query.trim());
                    }
                  }}
                />
                {query ? (
                  <button className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={() => { setQuery(""); scanRef.current?.focus(); }}>
                    <Icon name="close" size={18} />
                  </button>
                ) : null}
                <CameraButton locale={locale} active={camera} onClick={() => setCamera(!camera)} />
              </label>
              <button className="codes-btn" onClick={() => setCodesOpen(true)}><Icon name="list" />{dt(locale, "codes.title")}</button>
              {orders.enabled ? (
                <button className="codes-btn" onClick={() => setOrdersOpen(true)}><Icon name="calendar" />{dt(locale, "co.title")}{openOrders > 0 ? <b className="count">{openOrders}</b> : null}</button>
              ) : null}
              {hasScales ? (
                <button className="scale-btn" onClick={() => void weigh(needle ? goods.find(byWeight) : undefined)}><Icon name="scales" />{dt(locale, "status.scales")}</button>
              ) : null}
              <div className="till-slots" role="group" aria-label={dt(locale, "pos.holdQueue")}>
                {QUEUE_SLOTS.map((n) => (
                  <button key={n} className={slot === n ? "active" : heldSlots.has(n) ? "held" : ""} aria-pressed={slot === n} onClick={() => void switchQueue(n)}>{n}</button>
                ))}
              </div>
            </div>

            <div className="till-cart" ref={cartRef}>
              {cart.length === 0 ? (
                <div className="till-empty"><Icon name="pos" size={34} /><p>{dt(locale, "cart.empty")}</p></div>
              ) : (
                cart.map((line, idx) => (
                  <CartRow
                    key={`${line.productId}-${idx}`}
                    locale={locale}
                    line={line}
                    low={lowNote(line)}
                    auto={line.discountBy === "card" ? dt(locale, "disc.byCard") : [discountName(line.discountBy, discounts.rules), promoOverCard(line, customer) ? dt(locale, "disc.cardOff") : null].filter(Boolean).join(", ") || null}
                    maxDiscount={maxDiscount}
                    onQty={(qty) => setQty(idx, qty)}
                    onDiscount={(percent) => setDiscount(idx, percent)}
                    onRemove={() => void persistCart(cartNow.current.filter((_, i) => i !== idx))}
                    onRemoveMark={(code) => removeMark(idx, code)}
                  />
                ))
              )}
            </div>

            <div className="till-goods">
              <div className="goods-head">
                <h2>{dt(locale, needle ? (goods.length > 1 ? "pos.foundMany" : "pos.found") : quickGoods.length > 0 ? "pos.quickTiles" : "pos.allGoods")}</h2>
                <LowStock locale={locale} products={products} alerts={alerts} name={(p) => productName(locale, p)} />
              </div>
              {goods.length === 0 ? <p className="hint">{dt(locale, needle ? "products.notFound" : products.length === 0 ? "pos.noGoods" : "pos.quickTilesEmpty")}</p> : null}
              {products.length === 0 && canStock && !needle ? (
                <button className="accent first-goods" onClick={() => setTab("products")}>{dt(locale, "pos.addGoods")}</button>
              ) : null}
              <div className="goods-grid">
                {goods.map((p) => (
                  <button key={p.id} className="good" onClick={() => pickGood(p)}>
                    {tillCodeOf(p) ? <i className="good-code">{tillCodeOf(p)}</i> : null}
                    <b>{productName(locale, p)}</b>
                    <span>{formatAmdAmount(p.salePriceAmd)} ֏</span>
                    {alerts.has(p.id) ? <em className={alerts.get(p.id)!.level}>{stockLeft(locale, p, alerts.get(p.id)!)}</em> : null}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <div className="till-dock phone-only">
            <span>{dt(locale, prepaid > 0 ? "co.due" : "pay.total")}<strong>{formatAmdAmount(due)} ֏</strong></span>
            {shiftOpen ? (
              <button className="primary" disabled={cart.length === 0} onClick={() => setPayOpen(true)}>{dt(locale, "pay.now")}</button>
            ) : (
              <button className="accent" onClick={openShift}>{dt(locale, "shift.open")}</button>
            )}
          </div>

          <aside className="till-pay">
            <button data-back className="pay-back phone-only" onClick={() => setPayOpen(false)}>← {dt(locale, "pay.backToCart")}</button>
            <div className="till-status">
              <i className={`dot ${shiftOpen ? hdmState.dot : "warn"}`} />
              <span>{dt(locale, shiftOpen ? hdmState.label : "pos.shiftClosed")}</span>
              {shiftOpen ? null : (
                <button className="accent" onClick={openShift}>
                  {dt(locale, "shift.open")}
                </button>
              )}
            </div>
            {notes}
            {customer ? (
              <div className="till-customer on">
                <Icon name="card" />
                <span>
                  <b>{customer.name}</b>
                  {[customer.wholesale ? dt(locale, "wh.tag") : customer.pct > 0 || creditLimit <= 0 ? `${customer.pct} %` : "", debt < 0 ? dt(locale, "cr.ahead").replace("{sum}", `${formatAmdAmount(-debt)} ֏`) : creditLimit > 0 || debt > 0 ? dt(locale, "cr.state").replace("{debt}", `${formatAmdAmount(debt)} ֏`).replace("{limit}", `${formatAmdAmount(creditLimit)} ֏`) : ""].filter(Boolean).join(" · ")}
                  {debt > 0 ? <button className="debt-pay" onClick={() => setPayingDebt(true)}>{dt(locale, "cr.take")}</button> : null}
                </span>
                <button className="icon-btn" title={dt(locale, "disc.removeCard")} aria-label={dt(locale, "disc.removeCard")} onClick={() => pickCustomer(null)}><Icon name="close" size={18} /></button>
              </div>
            ) : discounts.customers.length > 0 || discounts.newCardPct > 0 ? (
              <button className="till-customer" onClick={() => setPickingCard(true)}><Icon name="card" />{dt(locale, "disc.card")}</button>
            ) : null}
            {order ? (
              <div className="till-customer on">
                <Icon name="calendar" />
                <span><b>{order.name}</b>{[order.dueTime, order.note].filter(Boolean).join(" · ")}</span>
                <button className="icon-btn" title={dt(locale, "co.remove")} aria-label={dt(locale, "co.remove")} onClick={() => void persistCart([], null).then(() => setCustomer(null))}><Icon name="close" size={18} /></button>
              </div>
            ) : null}
            {savedAmd > 0 ? <p className="till-saved">{dt(locale, "disc.saved")} <b>{formatAmdAmount(savedAmd)} ֏</b></p> : null}
            {prepaid > 0 ? (
              <>
                <p className="till-sum">{dt(locale, "pay.total")} <b>{formatAmdAmount(total)} ֏</b></p>
                <p className="till-sum">{dt(locale, "co.advance")} <b>−{formatAmdAmount(prepaid)} ֏</b></p>
              </>
            ) : null}
            <div className="till-total"><span>{dt(locale, prepaid > 0 ? "co.due" : "pay.total")}</span><strong>{formatAmdAmount(due)} ֏</strong></div>
            <div className={creditLimit > 0 ? "methods four" : "methods"} role="group">
              {PAY_METHODS.filter((m) => m.id !== "credit" || creditLimit > 0).map((m) => (
                <button key={m.id} className={payment === m.id ? "active" : ""} aria-pressed={payment === m.id} onClick={() => pickPayment(m.id)}>
                  <Icon name={m.icon} size={22} />
                  {dt(locale, m.label)}
                </button>
              ))}
            </div>
            {payment === "card" ? null : (
              <>
                <div className="tender-panel">
                  <label className="tender-field">
                    {dt(locale, payment === "credit" ? "cr.paysNow" : payment === "mixed" ? "pay.byCash" : "pay.tendered")}
                    <span className="tender-box">
                      <input
                        ref={tenderRef}
                        id="tendered-input"
                        className="tender-input"
                        inputMode={onPhone() ? "none" : "numeric"}
                        autoComplete="off"
                        placeholder={payment === "cash" && due > 0 ? formatAmdAmount(due) : "0"}
                        value={tenderInput}
                        onChange={(e) => setTenderInput(e.target.value.replace(/\D/g, "").slice(0, 9))}
                      />
                      {tenderInput ? (
                        <button className="icon-btn" title={dt(locale, "pay.clearTender")} aria-label={dt(locale, "pay.clearTender")} onClick={() => setTenderInput("")}>
                          <Icon name="close" size={18} />
                        </button>
                      ) : null}
                    </span>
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
                </div>
                <div className="numpad">
                  {NUMPAD_KEYS.map((k) => (
                    <button key={k} aria-label={k} onClick={() => {
                      setTenderInput((prev) => applyTenderKey(prev, k));
                      tenderRef.current?.focus();
                    }}>{k === "⌫" ? <Icon name="backspace" size={24} /> : k}</button>
                  ))}
                </div>
              </>
            )}
            <div className="till-go">
              <button className="primary pay-now" disabled={cart.length === 0 || printing !== null} onClick={() => void checkout()}>
                {prepaid > 0 && due === 0 ? dt(locale, "co.give") : payment === "credit" && cardDue > 0 ? `${dt(locale, "cr.method")} ${formatAmdAmount(cardDue)} ֏` : `${dt(locale, "pay.now")} ${due > 0 ? `${formatAmdAmount(due)} ֏` : ""}`}
              </button>
              <button
                className="hold"
                title={dt(locale, "pos.holdQueue")}
                aria-label={dt(locale, "pos.holdQueue")}
                disabled={cart.length === 0 || freeSlot === undefined}
                onClick={() => freeSlot !== undefined && void switchQueue(freeSlot)}
              >
                <Icon name="pause" />
              </button>
            </div>
            {onPhone() ? null : <p className="hotkeys">{dt(locale, "hotkeys.hint")}</p>}
          </aside>
        </div>
      )}

      {tab === "receipts" && canReturn && (
        <ReceiptsView locale={locale} receipts={receipts} canReturn={canReturn} onReload={() => api.listReceipts().then(setReceipts)} />
      )}
      {tab === "shift" && canShiftAdmin && (
        <ShiftView locale={locale} info={shiftInfo as ShiftInfo | null} onReload={() => api.getShift().then(setShiftInfo)} />
      )}
      {tab === "products" && canStock && (
        <ProductsView locale={locale} products={products} alerts={alerts} canStock={canStock} canCost={canCost} onReload={refreshCatalog} />
      )}
      {tab === "problems" && canShiftAdmin && <ProblemsView locale={locale} />}
      {tab === "hardware" && settings && canShiftAdmin && (
        <HardwareView locale={locale} settings={settings} isOwner={user?.role === "owner"} onSaved={setSettings} />
      )}
      {tab === "hardware" && !canShiftAdmin && (
        <div className="view error">{dt(locale, "error.forbidden")}</div>
      )}
      </div>

      {printing && (
        <div className="modal" role="alertdialog" aria-live="assertive">
          <div className="printing">
            <i className="spinner" />
            <h2>{printing === "cash" || printing === "credit" ? dt(locale, "pay.printing") : dt(locale, "pay.printingCard")}</h2>
            <strong>{formatAmdAmount(printing === "mixed" ? cardDue : due)} ֏</strong>
            {printing === "mixed" && <p className="muted">{dt(locale, "pay.byCash")}: {formatAmdAmount(cashDue)} ֏ · {dt(locale, "pay.total")}: {formatAmdAmount(due)} ֏</p>}
            {printing === "credit" && <p className="muted">{dt(locale, "cr.method")}: {formatAmdAmount(cardDue)} ֏</p>}
            {printing !== "cash" && printing !== "credit" && <p className="hint">{dt(locale, "pay.cancelOnDevice")}</p>}
          </div>
        </div>
      )}

      {pickingCard && !printing && (
        <CustomerPicker locale={locale} customers={discounts.customers} newCardPct={discounts.newCardPct} debts={orders.debts} onPick={pickCustomer} onClose={() => setPickingCard(false)} />
      )}
      {payingDebt && customer && debt > 0 && !asking && (
        <DebtPay
          locale={locale}
          customer={customer}
          debt={debt}
          onDone={async (note) => {
            setOrders(await api.orders());
            setPayingDebt(false);
            setSuccessNote(note);
          }}
          onUnsure={() => void loadUnsure(true)}
          onClose={() => setPayingDebt(false)}
        />
      )}
      {ordersOpen && !printing && !asking && (
        <Orders
          locale={locale}
          orders={orders.list}
          cart={cart}
          total={total}
          customer={customer}
          canGive={cart.length === 0 || freeSlot !== undefined}
          canReturn={canReturn}
          onGive={(o) => void giveOrder(o)}
          onPlaced={async () => {
            setCustomer(null);
            await persistCart([], null);
          }}
          onChanged={async () => setOrders(await api.orders())}
          onUnsure={() => void loadUnsure(true)}
          onClose={() => setOrdersOpen(false)}
        />
      )}
      {codesOpen && !printing && (
        <CodeList
          locale={locale}
          products={products}
          onPick={(product) => {
            setCodesOpen(false);
            setQuery("");
            pickGood(product);
          }}
          onScan={(code) => void handleScan(code)}
          onClose={() => setCodesOpen(false)}
        />
      )}

      {weighing && !printing && newGoods === null && (
        <Weigh
          key={weighing.product.id}
          locale={locale}
          product={weighing.product}
          name={productName(locale, weighing.product)}
          note={weighing.note}
          onScale={hasScales && byWeight(weighing.product) ? () => void weigh(weighing.product) : undefined}
          onAdd={(qty) => {
            const { product } = weighing;
            setWeighing(null);
            setQuery("");
            void addProduct(product, qty);
          }}
          onScan={(code) => void handleScan(code)}
          onClose={() => setWeighing(null)}
        />
      )}

      {asking && unsure[0] && !printing && (
        <PendingReceipt
          locale={locale}
          job={unsure[0]}
          onLater={() => setAsking(false)}
          onDone={(left, printed) => {
            const job = unsure[0];
            setUnsure(left);
            setAsking(left.length > 0);
            setError(null);
            setPayFailed(false);
            if (!printed) return;
            // чек вышел: корзина уже продана, второй раз её пробивать нельзя
            if (job?.kind === "sale" && job.totalAmd === total) {
              setCustomer(null);
              void persistCart([], null);
            }
            setTenderInput("");
            setSuccessNote(dt(locale, "pay.successReady"));
            void refreshCatalog();
          }}
        />
      )}

      {newGoods && canStock && (
        <ProductDrawer
          locale={locale}
          initial={newGoods.form}
          note={dt(locale, "pos.newGoods")}
          canCost={canCost}
          onClose={() => setNewGoods(null)}
          onSaved={async (product) => {
            await refreshCatalog();
            await addProduct(product, 1, newGoods.mark);
            setNewGoods(null);
          }}
        />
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

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const RECEIPT_NAMES = { sale: "receipts.sale", return: "receipts.return", advance: "receipts.advance", advance_return: "receipts.advanceReturn" } as const;

/** Действие с ՀԴՄ: пока оно идёт, повторное нажатие ничего не отправляет, а отказ виден на экране. */
function ReceiptsView({ locale, receipts, canReturn, onReload }: { locale: Locale; receipts: ReceiptRecord[]; canReturn: boolean; onReload: () => void }) {
  const [selected, setSelected] = useState<ReceiptRecord | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  /** Какие именно упаковки возвращают: у маркированного товара каждая со своим кодом. */
  const [marks, setMarks] = useState<Record<number, string[]>>({});
  const [msg, setMsg] = useState("");
  const [camera, setCamera] = useState(false);
  /** Оплата долга, которую возвращают: ждёт второго нажатия. */
  const [sure, setSure] = useState("");
  const { busy, error, run } = useDeviceAction(locale);
  const items = selected?.items
    .map((i) => ({ rpid: i.rpid, quantity: qty[i.rpid] ?? 0, ...(i.marks?.length ? { marks: marks[i.rpid] ?? [] } : {}) }))
    .filter((i) => i.quantity > 0) ?? [];

  const open = (r: ReceiptRecord) => {
    setSelected(r);
    setMsg("");
    // у маркированного товара к возврату предлагаем только упаковки, которые ещё не вернули
    setQty(Object.fromEntries(r.items.map((i) => [i.rpid, i.marks?.length ? Math.min(i.qty, i.marks.length) : i.qty])));
    setMarks(Object.fromEntries(r.items.map((i) => [i.rpid, i.marks ?? []])));
  };
  const setItemQty = (rpid: number, value: number) => {
    setQty({ ...qty, [rpid]: value });
    setMarks({ ...marks, [rpid]: trimMarks(marks[rpid], value) ?? [] });
  };
  const toggleMark = (item: ReceiptRecord["items"][number], code: string) => {
    const now = marks[item.rpid] ?? [];
    const add = !now.includes(code);
    setMarks({ ...marks, [item.rpid]: add ? [...now, code] : now.filter((mark) => mark !== code) });
    setQty({ ...qty, [item.rpid]: Math.min(item.qty, Math.max(0, (qty[item.rpid] ?? 0) + (add ? 1 : -1))) });
  };

  /** Упаковку поднесли к сканеру: чек находится сам, и в возврат идёт только то, что отсканировали. */
  const scan = async (code: string) => {
    if (busy) return;
    const mark = parseEmark(code)?.code;
    if (!mark) return;
    const known = selected?.items.find((i) => i.marks?.includes(mark));
    if (selected && known) {
      if (!scanned.current) {
        scanned.current = true;
        setQty({ [known.rpid]: 1 });
        setMarks({ [known.rpid]: [mark] });
      } else if (!marks[known.rpid]?.includes(mark)) toggleMark(known, mark);
      return;
    }
    const sale = await window.marketpro.receiptByEmark(mark);
    const line = sale?.items.find((i) => i.marks?.includes(mark));
    if (!sale || !line) return setMsg(dt(locale, "emark.returnUnknown"));
    open(sale);
    scanned.current = true;
    setQty({ [line.rpid]: 1 });
    setMarks({ [line.rpid]: [mark] });
  };
  /** Первый скан оставляет в возврате только себя, следующие добавляют. */
  const scanned = useRef(false);
  const latest = useRef(scan);
  latest.current = scan;
  useEffect(() => listenForScans((code) => void latest.current(code), () => false), []);

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h2>{dt(locale, "tab.receipts")}</h2>
          <span className="muted">{dt(locale, "emark.returnScan")}</span>
        </div>
        <CameraButton locale={locale} active={camera} onClick={() => setCamera(!camera)} />
      </div>
      {camera && !selected && <CameraScan locale={locale} message={msg} paused={busy} onScan={(code) => void scan(code)} onClose={() => setCamera(false)} />}
      {!selected && (msg || error) && !camera && <div className="error">{msg || error}</div>}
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
                  <span className={r.type === "sale" || r.type === "advance" ? "tag" : "tag warn"}>{dt(locale, r.type.startsWith("advance") && !r.orderId ? (r.type === "advance" ? "cr.title" : "cr.paymentReturn") : RECEIPT_NAMES[r.type])}</span> {formatDate(r.createdAt)}
                </td>
                <td>{r.items.map((i) => `${i.productName} × ${i.qty}`).join(", ")}</td>
                <td className="muted nowrap" data-label={dt(locale, "status.hdm")}>{r.hdmCrn} / {r.hdmRseq}</td>
                <td className="num" data-label={dt(locale, "pos.cash")}>{formatAmdAmount(r.cashAmd)}</td>
                <td className="num" data-label={dt(locale, "pos.card")}>{formatAmdAmount(r.cardAmd)}</td>
                <td className="num" data-label={dt(locale, "pay.total")}><b>{formatAmdAmount(r.totalAmd)} ֏</b>{r.prepaidAmd > 0 ? <div className="muted">{dt(locale, "co.advance")} {formatAmdAmount(r.prepaidAmd)} ֏</div> : null}{r.creditAmd > 0 ? <div className="muted">{dt(locale, "cr.method")} {formatAmdAmount(r.creditAmd)} ֏</div> : null}</td>
                <td className="num">
                  {canReturn && r.type === "sale" && (
                    <button onClick={() => { scanned.current = false; open(r); }}>{dt(locale, "pos.return")}</button>
                  )}
                  {canReturn && r.type === "advance" && !r.orderId && !receipts.some((x) => x.originalReceiptId === r.id) && (
                    <button disabled={busy} onClick={() => (sure === r.id ? void run(async () => { setSure(""); await window.marketpro.returnDebtPayment(r.id); onReload(); }) : setSure(r.id))}>{dt(locale, sure === r.id ? "co.sure" : "pos.return")}</button>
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
            <p className="hint">{dt(locale, selected.prepaidAmd > 0 ? "co.whole" : "receipts.qtyReturn")}</p>
            {selected.items.map((item) => (
              <div className="return-item" key={item.id}>
              <div className="return-row">
                <span><b>{item.productName}</b> <span className="muted">{formatAmdAmount(item.unitPriceAmd)} ֏ / {unitLabel(locale, item.unit)}</span></span>
                <input type="number" min={0} max={item.qty} step={item.unit === "կգ" ? 0.001 : 1} disabled={selected.prepaidAmd > 0} value={qty[item.rpid] ?? 0} onChange={(e) => setItemQty(item.rpid, Math.min(item.qty, Math.max(0, Number(e.target.value) || 0)))} />
                <span className="muted">/ {item.qty}</span>
              </div>
              {item.marks?.length ? (
                <div className="cart-marks" role="group" aria-label={dt(locale, "emark.returnPick")}>
                  <span className="muted">{dt(locale, "emark.returnPick")}</span>
                  {item.marks.map((code) => {
                    const on = Boolean(marks[item.rpid]?.includes(code));
                    return <button key={code} type="button" className={`tag ${on ? "ok" : ""}`} aria-pressed={on} onClick={() => toggleMark(item, code)}>…{emarkTail(code)}</button>;
                  })}
                </div>
              ) : null}
              </div>
            ))}
            {error && <div className="error">{error}</div>}
            {msg && <pre className="device-log">{msg}</pre>}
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

function ProductsView({ locale, products, alerts, canStock, canCost, onReload }: { locale: Locale; products: ProductRecord[]; alerts: StockAlerts; canStock: boolean; canCost: boolean; onReload: () => Promise<void> }) {
  const [form, setForm] = useState<ProductForm | null>(null);
  const [receiving, setReceiving] = useState<{ startWith: string | null } | null>(null);
  const [ready, setReady] = useState(false);
  const [armed, setArmed] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(ROWS_FIRST);
  const [onlyLow, setOnlyLow] = useState(false);
  const { busy, error, run } = useDeviceAction(locale);
  // поиск идёт по всем товарам, а строк на экране столько, чтобы касса не подвисала
  const needle = search.trim().toLowerCase();
  const pool = useMemo(() => (onlyLow ? products.filter((p) => alerts.has(p.id)) : products), [products, alerts, onlyLow]);
  const { sections, pick, goods, choose, key } = useSections(pool, locale);
  const shown = needle ? searchGoods(needle, goods) : goods;
  useEffect(() => setLimit(ROWS_FIRST), [search, key]);
  const totalUnits = products.reduce((sum, p) => sum + (p.stockQty > 0 ? p.stockQty : 0), 0);
  const outOfStock = products.filter((p) => p.stockQty <= 0).length;

  if (canStock && receiving) {
    return (
      <ReceiveView
        locale={locale}
        products={products}
        canCost={canCost}
        startWith={receiving.startWith}
        onReload={onReload}
        onClose={() => setReceiving(null)}
      />
    );
  }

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
          <button className={`stat-card ${alerts.size > 0 ? "warn" : ""} ${onlyLow ? "active" : ""}`} aria-pressed={onlyLow} onClick={() => setOnlyLow(!onlyLow)}><span>{dt(locale, "low.title")}</span><strong>{alerts.size}</strong></button>
          <div className={`stat-card ${outOfStock > 0 ? "warn" : ""}`}><span>{dt(locale, "products.statOut")}</span><strong>{outOfStock}</strong></div>
        </div>
      </div>
      <div className="searchrow">
        <input autoFocus={!onPhone()} value={search} placeholder={dt(locale, "products.search")} aria-label={dt(locale, "products.search")} onChange={(e) => setSearch(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.select(); }} />
        {canStock && <button className="accent" onClick={() => setReceiving({ startWith: null })}>{dt(locale, "receive.open")}</button>}
        {canStock && <button onClick={() => setForm(EMPTY_PRODUCT)}>+ {dt(locale, "products.add")}</button>}
        {canStock && <button onClick={() => setReady(true)}><Icon name="list" size={18} /> {dt(locale, "ready.title")}</button>}
      </div>
      {error && <div className="error">{error}</div>}
      <div className="with-sections">
      <SectionList locale={locale} sections={sections} pick={pick} total={pool.length} onPick={choose} />
      <div>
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
            {shown.slice(0, limit).map((p, index) => (
              <Fragment key={p.id}>
              {!needle && <SectionRow locale={locale} product={p} before={shown[index - 1]} pick={pick} sections={sections} columns={canCost ? 6 : 5} />}
              <tr>
                <td className="cart-name"><b>{productName(locale, p)}</b><span>{tillCodeOf(p) ? `${dt(locale, "codes.short").replace("{code}", tillCodeOf(p)!)} · ` : ""}{p.brand ? `${p.brand} · ` : ""}{p.sku}{p.barcodes[0] ? ` · ${p.barcodes[0]}` : ""}{p.isQuickTile ? " · ★" : ""}</span></td>
                <td data-label={dt(locale, "products.adg")}><span className="badge">{p.adgCode}</span></td>
                <td className="num" data-label={dt(locale, "products.price")}><b>{formatAmdAmount(p.salePriceAmd)} ֏</b></td>
                {canCost && <td className="num muted" data-label={dt(locale, "products.cost")}>{p.costPriceAmd == null ? "—" : `${formatAmdAmount(p.costPriceAmd)} ֏`}</td>}
                <td className="num" data-label={dt(locale, "products.stock")}><span className={p.stockQty <= 0 ? "tag bad" : alerts.has(p.id) ? "tag warn" : "tag"} title={alerts.has(p.id) ? stockLeft(locale, p, alerts.get(p.id)!) : undefined}>{p.stockQty} {unitLabel(locale, p.unit)}</span></td>
                <td className="actions">
                  <button className="icon-btn" disabled={busy} title={dt(locale, "products.printTag")} aria-label={dt(locale, "products.printTag")} onClick={() => void run(() => printTags([{ productId: p.id, copies: 1 }]))}><Icon name="printer" size={19} /></button>
                  {canStock && <button className="icon-btn" title={dt(locale, "products.receive")} aria-label={dt(locale, "products.receive")} onClick={() => setReceiving({ startWith: p.id })}><Icon name="plus" size={19} /></button>}
                  {canStock && <button className="icon-btn" title={dt(locale, "products.edit")} aria-label={dt(locale, "products.edit")} onClick={() => setForm(productToForm(p))}><Icon name="edit" size={19} /></button>}
                  {canStock && (
                    <button
                      className={armed === p.id ? "danger" : "icon-btn"}
                      title={dt(locale, "products.delete")}
                      aria-label={armed === p.id ? undefined : dt(locale, "products.delete")}
                      onBlur={() => setArmed("")}
                      onClick={() => {
                        if (armed !== p.id) return setArmed(p.id);
                        setArmed("");
                        void run(() => window.marketpro.deleteProduct(p.id).then(() => onReload()));
                      }}
                    >
                      {armed === p.id ? dt(locale, "products.deleteSure") : <Icon name="trash" size={19} />}
                    </button>
                  )}
                </td>
              </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {shown.length > limit && <button className="more-rows" onClick={() => setLimit((n) => n + ROWS_NEXT)}>{dt(locale, "products.more")}: {shown.length - limit}</button>}
      </div>
      </div>
      {canStock && form && (
        <ProductDrawer
          locale={locale}
          initial={form}
          canCost={canCost}
          onClose={() => setForm(null)}
          onSaved={async () => {
            await onReload();
            setForm(null);
          }}
        />
      )}
      {canStock && ready && <ReadyGoods locale={locale} products={products} onAdded={onReload} onClose={() => setReady(false)} />}
    </div>
  );
}

/** Принтер этикеток выбирается из установленных в Windows: драйвер уже знает свою модель. */
function LabelPrinterCard({ locale, form, onChange }: { locale: Locale; form: DesktopSettings; onChange: (patch: Partial<DesktopSettings>) => void }) {
  const [printers, setPrinters] = useState<string[]>([]);
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useDeviceAction(locale);
  useEffect(() => {
    void window.marketpro.listPrinters().then(setPrinters).catch(() => setPrinters([]));
  }, []);
  const options = form.labelPrinter && !printers.includes(form.labelPrinter) ? [form.labelPrinter, ...printers] : printers;
  return (
    <section className="block">
      <h3>{dt(locale, "label.title")}</h3>
      <p className="hint">{dt(locale, "label.hint")}</p>
      <div className="formgrid">
        <label>{dt(locale, "label.printer")}
          <select value={form.labelPrinter} onChange={(e) => onChange({ labelPrinter: e.target.value })}>
            <option value="">{dt(locale, "label.none")}</option>
            {options.map((printer) => <option key={printer} value={printer}>{printer}</option>)}
          </select>
        </label>
        <label>{dt(locale, "label.size")}
          <select value={form.labelSize} onChange={(e) => onChange({ labelSize: e.target.value })}>
            {LABEL_SIZES.map((size) => <option key={size} value={size}>{size.replace("x", " × ")}</option>)}
          </select>
        </label>
      </div>
      <div className="row">
        <button
          disabled={busy || !form.labelPrinter}
          onClick={() => {
            setSent(false);
            void run(() => window.marketpro.testLabel({ printer: form.labelPrinter, size: form.labelSize })).then(setSent);
          }}
        >
          {busy ? dt(locale, "label.printing") : dt(locale, "label.test")}
        </button>
        {sent && <span className="ok">{dt(locale, "label.sent")}</span>}
      </div>
      {error && <div className="error">{error}</div>}
    </section>
  );
}

function hdmTestMessage(locale: Locale, result: HdmTestResult): string {
  if (result.code === "ok") {
    return result.detail && result.detail !== "ok" ? `${dt(locale, "hw.testOk")} · ${result.detail}` : dt(locale, "hw.testOk");
  }
  if (result.code === "empty_host") return dt(locale, "hw.testEmptyIp");
  if (result.code === "timeout") return dt(locale, "hw.testTimeout");
  // причина показывается кассиру и в поддержке: код ошибки ՀԴՄ или сообщение сети (пароль и токены сюда не попадают)
  const reason = result.detail.trim().slice(0, 160);
  const code = hdmErrorCode(reason);
  if (code !== null) return `${dt(locale, "hw.testFail")} · ${hdmErrorText(locale, code)}`;
  return reason ? `${dt(locale, "hw.testFail")} · ${reason}` : dt(locale, "hw.testFail");
}

function HardwareView({ locale, settings, isOwner, onSaved }: { locale: Locale; settings: DesktopSettings; isOwner: boolean; onSaved: (s: DesktopSettings) => void }) {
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
      {isOwner && !onPhone() ? <TaxCard locale={locale} /> : null}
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
        {onPhone() && <p className="low-note">{dt(locale, "hw.phoneHdm")}</p>}
      </section>
      <section className="block">
        <h3>{dt(locale, "hw.scannerTitle")}</h3>
        <p className="hint">{dt(locale, "hw.scannerHint")}</p>
      </section>
        <DeviceSalesCard
          locale={locale}
          auto={Boolean(form.deviceSalesLive)}
          onAuto={(deviceSalesLive) => {
            setForm({ ...form, deviceSalesLive });
            void window.marketpro.saveSettings({ deviceSalesLive }).then(onSaved);
          }}
        />
        <UpdateSettingsCard locale={locale} />
        <DevicesCard locale={locale} form={form} onChange={(patch) => setForm({ ...form, ...patch })} />
        <LabelPrinterCard locale={locale} form={form} onChange={(patch) => setForm({ ...form, ...patch })} />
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
            {isOwner ? <HdmTestCard locale={locale} /> : null}
          </details>
        </section>
      </div>
      <div className="savebar">
        <button className="accent" onClick={() => void window.marketpro.saveSettings({ ...form, locale }).then((next) => { onSaved(next); setSaved(true); window.setTimeout(() => setSaved(false), 2500); })}>{dt(locale, "hw.save")}</button>
        {saved && <span className="tag ok">{dt(locale, "hw.saved")}</span>}
      </div>
    </div>
  );
}
