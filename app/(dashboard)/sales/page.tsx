"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ShoppingCart, Search, Plus, Minus, X, CheckCircle, User, Phone, MapPin,
  Receipt, Package, QrCode, Truck, Printer, Tag, Store, Banknote, Gift, Zap, UserCheck, Users, CalendarClock,
  CalendarDays, Hourglass, ArrowLeftRight, Pencil,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { bookSaleWithUpaya, createFutureOrder, createSale, estimateCourierRate, getCourierStatus, getFutureOrder, updateNote } from "@/app/actions";
import { NoteReference } from "@/components/notes/NoteReference";
import { UpayaHubPicker } from "@/components/shared/UpayaHubPicker";
import { BATCH_COURIER_SERVICES, courierMobile, DOOR_TO_DOOR, type CourierArea } from "@/lib/courier";
import { cn, formatNPR } from "@/lib/utils";
import { ProductCardPlaceholder, TransactionRowPlaceholder } from "@/components/skeletons/placeholders";
import { EmptyState } from "@/components/shared/EmptyState";
import { Modal } from "@/components/shared/Modal";
import { Button } from "@/components/shared/Button";
import { CustomerLabelDialog } from "@/components/shared/CustomerLabelDialog";
import { ReceiptDialog } from "@/components/shared/ReceiptDialog";
import { ShowMoreButton, useShowMore } from "@/components/shared/ShowMore";
import { useResources } from "@/lib/useResources";
import { resources } from "@/lib/resources";
import { fetchResource } from "@/lib/resourceCache";
import { mutate } from "@/lib/mutate";
import { PAY_VIA_LABEL, ONLINE_VIAS, paymentPartsLabel, type OnlineVia, type PaymentPart } from "@/lib/payments";
import { countsAsSale, deliveryAddress, isExchangeOrder, findCustomerMatches, INSTANT_COURIERS, instantCourierLabel, isInstantCourier, itemOptions, itemOptionsText, PAYMENT_STYLES, type CustomerMatch, type InstantCourier } from "@/lib/orders";
import { altPhoneProblem, nameProblem, normalizePhone, parseCustomerCode, phoneProblem } from "@/lib/customerIdentity";
import { useStoreProfile } from "@/lib/storeProfile";
import { shopOfProducts, useShop } from "@/lib/shop";
import { addDays, MAX_DAYS_AHEAD, nepalToday, sendOnLabel, type FutureKind } from "@/lib/futureOrders";
import { creditFor, exchangeableUnits, exchangeOf, unitCredits, unitsInOpenExchanges } from "@/lib/exchange";
import { Swatch, VariantPicker } from "@/components/shared/VariantStock";
import { discountLabel, lineDiscountCut, orderDiscountCut, type LineDiscount, type OrderDiscount } from "@/lib/orderDiscount";
import { DiscountPopover } from "@/components/orders/DiscountPopover";
import { ShopPrice } from "@/components/shared/ShopPrice";
import { useWebsiteDiscounts } from "@/lib/useWebsiteDiscounts";
import { websiteLineDiscount } from "@/lib/websiteDiscounts";

/** "size", "colour" or "colour and size": what a product makes you choose. */
const pickAxes = (p: { variants: { size: string; color: string }[] }) => {
  const sizes = p.variants.some(v => v.size.trim());
  const colours = p.variants.some(v => v.color.trim());
  return sizes && colours ? "colour and size" : colours ? "colour" : "size";
};
import type { ActionResult, Product, Sale } from "@/lib/types";

interface CartItem {
  productId: string;
  name: string;
  sku: string;
  /** The price charged: listPrice less this line's discount, which shows as a discount. */
  unitPrice: number;
  /** The product's normal selling price. */
  listPrice: number;
  /** A discount on this line only (Rs off each piece, or a %), as staff typed it. */
  discount?: LineDiscount | null;
  /** Follows the website's discount for this product, until staff set or remove one by hand. */
  followWebsite?: boolean;
  quantity: number;
  /** For products with sizes: the size/colour row sold, and its label ("M · Navy"). */
  variantId?: string | null;
  variantLabel?: string;
}

/** One cart line per product, or per size/colour of a sized product. */
const lineKey = (c: { productId: string; variantId?: string | null }) => `${c.productId}:${c.variantId ?? ""}`;

type CompletedSale = Awaited<ReturnType<typeof createSale>> extends ActionResult<infer T> ? T : never;

const CUSTOMER_FIELDS = [
  { label: "Customer Name", icon: User, key: "name", placeholder: "Customer name", type: "text" },
  { label: "Phone", icon: Phone, key: "phone", placeholder: "Phone number", type: "tel" },
  { label: "Address", icon: MapPin, key: "address", placeholder: "Delivery address", type: "text" },
] as const;

/** altPhone: a second number to try, shown once staff press + next to the phone. */
const BLANK_CUSTOMER = { name: "", address: "", phone: "", altPhone: "" };

/**
 * Walk-in: sold over the counter and paid now. Delivery: sent to the customer,
 * usually cash on delivery. PR: given free to someone for promotion, so stock
 * goes out but nothing is charged or counted as a sale.
 */
type SaleMode = "walkin" | "delivery" | "pr";
/** Walk-in: handed over at the studio, or paid now and sent with Yango or Pathao. */
type WalkInVia = "studio" | InstantCourier;

// The sale in progress survives a reload or a closed tab on this device.
const DRAFT_KEY = "rulify-pos-draft";
type Draft = {
  cart: CartItem[];
  customer: typeof BLANK_CUSTOMER;
  mode: SaleMode;
  courierService?: number;
  walkInVia?: WalkInVia;
  deliveryAmount: number;
  /** Delivery: the Upaya hub location chosen. */
  hub?: CourierArea | null;
  /** The existing customer this order is linked to. */
  linkedId?: string | null;
  /** Saved as a future order (sent later) instead of completed now. */
  future?: boolean;
  /** Which kind: waiting for stock, or in stock and sent on the customer's date. */
  futureKind?: FutureKind;
  /** Scheduled: the date to send it on (YYYY-MM-DD). */
  sendOn?: string;
  /** The note this order is being entered from (Notes → Enter as order). */
  noteId?: string | null;
  /** An exchange: the order whose items come back, and how many of each line. */
  exchange?: Exchange | null;
  /** A saved future order opened here to change its items. */
  editingFuture?: EditingFuture | null;
};

/**
 * A saved future order opened in the POS (its Edit → Edit items). Saving replaces
 * it; what it set aside goes back on the shelf first, so it counts as in stock here.
 */
type EditingFuture = {
  id: string;
  customerName: string;
  /** Its send date as saved: keeping it is allowed even once it's due. */
  sendOn: string | null;
  aside: { productId: string; variantId: string | null; units: number }[];
};

/** An exchange in progress (lib/exchange.ts): the order being swapped from, and units coming back per line. */
type Exchange = { saleId: string; picked: Record<string, number> };

/** Reloads the Notes list in the background, so it shows a note ticked off from here. */
const refreshNotes = () => fetchResource(resources.notes.key, resources.notes.fetcher, { force: true }).catch(() => {});

/** Ticks off the note an order was entered from, once the order is saved. */
async function tickOffNote(id: string) {
  const done = await updateNote(id, { done: true }).catch(() => null);
  if (!done?.ok) return; // deleted meanwhile: nothing left to tick
  void refreshNotes();
  toast.success("The note is ticked off.", {
    id: `note-done-${id}`,
    description: "It's under Notes → Done.",
    action: { label: "Undo", onClick: () => void updateNote(id, { done: false }).then(refreshNotes, () => {}) },
  });
}

const smallField = "w-full pl-8 pr-3 py-2.5 text-xs rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/20";

/** Rs without ".00" on whole amounts, for the cart: Rs. 999 (Rs. 999.50 keeps its paisa). */
const rsShort = (n: number) => formatNPR(n).replace(/\.00$/, "");

export default function SalesPage() {
  const { products, categories, stocks, sales, loading, refetch } = useResources({
    products: resources.activeProducts,
    categories: resources.categories,
    stocks: resources.stocks,
    sales: resources.sales,
  });
  const { byProduct: websiteDiscounts, failed: discountsFailed, retry: retryDiscounts } = useWebsiteDiscounts(products);
  const store = useStoreProfile();
  const shop = useShop();

  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState("all");

  const [rawCart, setCart] = useState<CartItem[]>([]);
  const [customer, setCustomer] = useState(BLANK_CUSTOMER);
  // The alternative number box: open after +, and while it has a number in it.
  const [altOpen, setAltOpen] = useState(false);
  const showAlt = altOpen || customer.altPhone !== "";
  const altInput = useRef<HTMLInputElement>(null);
  // The note this order is being entered from, shown above the details.
  const [noteId, setNoteId] = useState<string | null>(null);
  // An existing customer staff confirmed this is, and the ones they said it isn't.
  const [linkedId, setLinkedId] = useState<string | null>(null);
  const [notSame, setNotSame] = useState<string[]>([]);
  const [deliveryAmount, setDeliveryAmount] = useState(0);
  // null means "follow the computed total"; a string is a manual override.
  const [codOverride, setCodOverride] = useState<string | null>(null);
  // The order discount: Rs off, a % of the items, or a lower final total typed into the
  // Total box (that one lapses by itself when the cart or the delivery charge changes).
  const [orderDiscount, setOrderDiscount] = useState<OrderDiscount | null>(null);
  // The discount pop-up: open for the whole order ("order") or one cart line (its lineKey).
  // `n` changes on every open, so the pop-up starts fresh each time.
  const [discountOpen, setDiscountOpen] = useState(false);
  // The total shows as a number; tapping it opens a box to type a lower total.
  const [editingTotal, setEditingTotal] = useState(false);
  const [discountTarget, setDiscountTarget] = useState({ id: "order", n: 0 });
  const discountAnchor = useRef<HTMLElement | null>(null);
  // While the amount received is being typed, a total it falls short of isn't questioned yet.
  const [receivedFocused, setReceivedFocused] = useState(false);
  const receivedInput = useRef<HTMLInputElement>(null);
  // Walk-in: all cash, all online, or a split of cash + online. Online is mobile banking or eSewa.
  const [walkInPay, setWalkInPay] = useState<"cash" | "online" | "split">("cash");
  const [onlineVia, setOnlineVia] = useState<OnlineVia>("mobile_banking");
  const [splitCash, setSplitCash] = useState("");
  const [splitOnline, setSplitOnline] = useState("");
  // Delivery orders: nothing paid yet, an advance paid, or paid in full.
  const [deliveryPay, setDeliveryPay] = useState<"cod" | "partial" | "paid">("cod");
  const [advance, setAdvance] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState<SaleMode>("delivery");
  // A future order: taken now, sent later, and not counted as a sale until it's moved
  // to the orders. Two kinds: waiting for stock (any size/colour, sold out or not; what's
  // in stock is set aside now), or in stock and sent on the customer's date (all set aside now).
  const [future, setFuture] = useState(false);
  const [futureKind, setFutureKind] = useState<FutureKind>("restock");
  const [sendOn, setSendOn] = useState("");
  // Only an order waiting for restock may go beyond what's in stock today.
  const restockFuture = future && futureKind === "restock";
  const scheduled = future && futureKind === "scheduled";
  // An exchange: this order sends replacements for items of an earlier order, which
  // come back (credited against this order). Started from that order's Exchange button.
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const [editingFuture, setEditingFuture] = useState<EditingFuture | null>(null);
  // A future order named in the link (?editFuture=…), loaded once the products are in.
  const [futureToOpen, setFutureToOpen] = useState<string | null>(null);
  const router = useRouter();
  // The exchange whose customer, address and hub were filled in already, so it happens once.
  const exchangeFilled = useRef<string | null>(null);
  const [walkInVia, setWalkInVia] = useState<WalkInVia>("studio");
  const [cashReceived, setCashReceived] = useState("");
  const [receiptExtras, setReceiptExtras] = useState<{
    walkIn: boolean;
    cashReceived: number | null;
    deliveryPay: "cod" | "partial" | "paid" | null;
    advance: number;
  }>({ walkIn: false, cashReceived: null, deliveryPay: null, advance: 0 });
  const searchRef = useRef<HTMLInputElement>(null);
  // The sized product whose size/colour is being picked.
  const [picking, setPicking] = useState<Product | null>(null);
  // Upaya courier: whether this store books with Upaya, the hub location for
  // this delivery, whether to book on "Complete Sale", and how the last booking went.
  const [upayaEnabled, setUpayaEnabled] = useState(false);
  const [hub, setHub] = useState<CourierArea | null>(null);
  // Off until staff tick it: a booking sends a real Upaya pickup.
  const [bookUpaya, setBookUpaya] = useState(false);
  const [courierBooking, setCourierBooking] = useState<{ state: "booking" | "booked" | "failed"; text: string } | null>(null);
  // Upaya's delivery charge for the chosen hub, filled into the Delivery field.
  const [hubRate, setHubRate] = useState<{ state: "loading" | "set" | "none"; charge?: number } | null>(null);
  // Upaya service: the rider brings it to the door (default), or the customer collects it from Upaya's branch.
  const [courierService, setCourierService] = useState<number>(DOOR_TO_DOOR);
  const serviceLabel = BATCH_COURIER_SERVICES.find(sv => sv.id === courierService)?.label.toLowerCase() ?? "door to door";
  const rateRequest = useRef(0);

  /** Chooses the hub and fills in Upaya's delivery charge for it (1 kg, with the chosen service, as booked). */
  async function chooseHub(area: CourierArea | null, service = courierService) {
    setHub(area);
    const id = ++rateRequest.current;
    if (!area) return setHubRate(null);
    setHubRate({ state: "loading" });
    const result = await estimateCourierRate(area.locationId, 1, service, exchange !== null).catch(() => null);
    if (id !== rateRequest.current) return; // a newer hub was chosen meanwhile
    if (result?.ok && typeof result.data === "number" && result.data > 0) {
      setDeliveryAmount(result.data);
      setHubRate({ state: "set", charge: result.data });
    } else {
      setHubRate({ state: "none" });
    }
  }
  useEffect(() => {
    getCourierStatus().then(result => { if (result.ok) setUpayaEnabled(result.data.enabled); }).catch(() => {});
  }, []);

  // Restore the unfinished sale once, then keep saving it as it changes.
  const draftLoaded = useRef(false);
  useEffect(() => {
    // Read after the first paint, so the server-rendered page and the first client render match.
    const frame = requestAnimationFrame(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<Draft>;
        if (Array.isArray(d.cart)) setCart(d.cart.map(c => ({ ...c, listPrice: c.listPrice ?? c.unitPrice })));
        if (d.customer) setCustomer({ ...BLANK_CUSTOMER, ...d.customer });
        if (d.mode === "walkin" || d.mode === "delivery" || d.mode === "pr") setMode(d.mode);
        if (d.walkInVia === "studio" || isInstantCourier(d.walkInVia)) setWalkInVia(d.walkInVia);
        if (typeof d.deliveryAmount === "number") setDeliveryAmount(d.deliveryAmount);
        if (d.hub && Number.isInteger(d.hub.areaId)) setHub(d.hub);
        if (BATCH_COURIER_SERVICES.some(sv => sv.id === d.courierService)) setCourierService(d.courierService as number);
        if (typeof d.linkedId === "string") setLinkedId(d.linkedId);
        if (d.future === true) setFuture(true);
        if (d.futureKind === "scheduled" || d.futureKind === "restock") setFutureKind(d.futureKind);
        if (typeof d.sendOn === "string") setSendOn(d.sendOn);
        if (typeof d.noteId === "string") setNoteId(d.noteId);
        if (d.exchange && typeof d.exchange.saleId === "string") {
          setExchange({ saleId: d.exchange.saleId, picked: d.exchange.picked && typeof d.exchange.picked === "object" ? d.exchange.picked : {} });
          exchangeFilled.current = d.exchange.saleId; // already filled in before the reload
        }
        if (d.editingFuture && typeof d.editingFuture.id === "string" && Array.isArray(d.editingFuture.aside)) setEditingFuture(d.editingFuture);
      }
    } catch {
      // A broken or blocked draft just means starting fresh.
    }
    // Notes → Enter as order: the link names the note (over one kept in the draft).
    // It's then dropped from the address, so a reload doesn't bring back a finished note.
    const params = new URLSearchParams(window.location.search);
    const fromNote = params.get("note");
    if (fromNote) setNoteId(fromNote);
    // An order's Exchange button: start an exchange for it (filled in once the orders load).
    const fromExchange = params.get("exchange");
    if (fromExchange) {
      setExchange({ saleId: fromExchange, picked: {} });
      exchangeFilled.current = null;
    }
    // A future order's Edit items: open it here (over whatever was in the cart).
    const fromFuture = params.get("editFuture");
    if (fromFuture) setFutureToOpen(fromFuture);
    if (fromNote || fromExchange || fromFuture) window.history.replaceState(null, "", window.location.pathname);
    draftLoaded.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!draftLoaded.current) return;
    try {
      const draft: Draft = { cart: rawCart, customer, mode, walkInVia, deliveryAmount, hub, courierService, linkedId, future, futureKind, sendOn, noteId, exchange, editingFuture };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // Storage full or blocked: the sale still works, it just won't survive a reload.
    }
  }, [rawCart, customer, mode, walkInVia, deliveryAmount, hub, courierService, linkedId, future, futureKind, sendOn, noteId, exchange, editingFuture]);

  // "/" jumps to the search/scan box from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [showReceipt, setShowReceipt] = useState(false);
  const [lastSale, setLastSale] = useState<CompletedSale | null>(null);
  const [showLabel, setShowLabel] = useState(false);
  const [printReceipt, setPrintReceipt] = useState(false);

  // On phones the cart sits below the catalog; a shortcut bar shows until it's in view.
  const cartRef = useRef<HTMLDivElement>(null);
  const [cartInView, setCartInView] = useState(false);
  useEffect(() => {
    if (!cartRef.current) return;
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting), { rootMargin: "0px 0px -35% 0px" });
    observer.observe(cartRef.current);
    return () => observer.disconnect();
  }, []);

  const stockByProduct = useMemo(() => {
    const totals = new Map<string, number>();
    for (const s of stocks) totals.set(s.productId, (totals.get(s.productId) ?? 0) + s.quantity);
    return totals;
  }, [stocks]);

  /** Units the future order being edited set aside: back on the shelf when it's saved, so available to it here. */
  const asideFor = (productId: string, variantId?: string | null) =>
    (editingFuture?.aside ?? [])
      .filter(a => a.productId === productId && (variantId === undefined || a.variantId === (variantId ?? null)))
      .reduce((n, a) => n + a.units, 0);
  const getStock = (productId: string) => (stockByProduct.get(productId) ?? 0) + asideFor(productId);

  // A restored cart may name products that were since deleted or deactivated; leave those out.
  const cart = useMemo(() => {
    if (loading) return rawCart;
    const ids = new Set(products.map(p => p.id));
    // Worked out here, not saved in the cart, so a website discount that starts or ends updates open carts too.
    return rawCart.filter(c => ids.has(c.productId)).map(c => {
      if (!c.followWebsite || mode === "pr") return c;
      const discount = websiteLineDiscount(websiteDiscounts.get(c.productId), c.listPrice);
      return { ...c, discount, unitPrice: c.listPrice - lineDiscountCut(discount, c.listPrice) };
    });
  }, [loading, products, rawCart, websiteDiscounts, mode]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(p => {
      const matchCat = catFilter === "all" || p.categoryId === catFilter;
      const matchSearch = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode?.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [products, search, catFilter]);

  const { visible: displayedProducts, remaining, step, showMore } = useShowMore(filteredProducts, 60);

  function notifyLimit(name: string, available: number) {
    toast.info(`Only ${available} of "${name}" in stock.`, { id: "cart-stock-limit" });
  }

  /** What's left for a cart line: that size's own stock for sized products. */
  function lineStock(item: { productId: string; variantId?: string | null }) {
    if (!item.variantId) return getStock(item.productId);
    return (products.find(p => p.id === item.productId)?.variants.find(v => v.id === item.variantId)?.quantity ?? 0) + asideFor(item.productId, item.variantId);
  }

  /** Products with sizes ask which one; others go straight in. */
  function addToCart(p: Product, variant?: Product["variants"][number]) {
    if (!variant && p.variants.length > 0) {
      setPicking(p);
      return;
    }
    const line = { productId: p.id, variantId: variant?.id ?? null };
    const available = lineStock(line);
    const label = variant ? [variant.size, variant.color].filter(Boolean).join(" · ") : undefined;
    const fullName = label ? `${p.name} (${label})` : p.name;
    // An order waiting for restock is sent once it's in, so today's stock doesn't limit it.
    if (!restockFuture && available <= 0) {
      if (variant) toast.info(`"${fullName}" is sold out.`, { id: "cart-stock-limit" });
      return;
    }
    if (!restockFuture && (cart.find(c => lineKey(c) === lineKey(line))?.quantity ?? 0) >= available) {
      notifyLimit(fullName, available);
      return;
    }
    setCart(prev => {
      const existing = prev.find(c => lineKey(c) === lineKey(line));
      if (existing) return prev.map(c => (lineKey(c) === lineKey(line) ? { ...c, quantity: c.quantity + 1 } : c));
      return [...prev, { ...line, name: p.name, sku: p.sku, unitPrice: p.sellingPrice, listPrice: p.sellingPrice, followWebsite: true, quantity: 1, variantLabel: label }];
    });
    setPicking(null);
  }

  // Barcode scanners type the code and press Enter.
  function onSearchKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    const q = search.trim().toLowerCase();
    if (!q) return;

    const customerCode = parseCustomerCode(q);
    if (customerCode) {
      const previous = sales.find(s => s.customer?.code === customerCode);
      if (previous) fillCustomerFrom(previous);
      else toast.error(`No customer found with ID ${customerCode}.`);
      setSearch("");
      return;
    }

    const exact = products.find(p => p.barcode?.toLowerCase() === q || p.sku.toLowerCase() === q);
    const target = exact ?? (filteredProducts.length === 1 ? filteredProducts[0] : undefined);
    if (target) {
      addToCart(target);
      setSearch("");
    }
  }

  function updateQty(item: CartItem, delta: number) {
    const available = lineStock(item);
    if (!restockFuture && delta > 0 && item.quantity >= available) {
      notifyLimit(item.name, available);
      return;
    }
    setCart(prev => prev.map(c => (lineKey(c) === lineKey(item) ? { ...c, quantity: Math.max(1, c.quantity + delta) } : c)));
  }

  /** Puts a discount on one line (or with null, takes it off); its price follows. */
  function setLineDiscount(item: CartItem, d: LineDiscount | null) {
    setCart(prev => prev.map(c => (lineKey(c) === lineKey(item)
      ? { ...c, discount: d, followWebsite: false, unitPrice: Math.max(0, c.listPrice - lineDiscountCut(d, c.listPrice)) }
      : c)));
    setCodOverride(null);
  }

  /** Opens the discount pop-up under `anchor`, for the order or one line; tapping the same one again closes it. */
  function openDiscount(id: string, anchor: HTMLElement) {
    if (discountOpen && discountTarget.id === id) return setDiscountOpen(false);
    discountAnchor.current = anchor;
    setDiscountTarget(t => ({ id, n: t.n + 1 }));
    setDiscountOpen(true);
  }

  /**
   * Moving to something that must come out of today's stock (a normal sale, or a
   * future order set aside for the customer's date): warns about lines beyond it.
   */
  function warnIfOverStock(to: "sale" | "scheduled") {
    const over = cart.filter(c => c.quantity > lineStock(c));
    if (!over.length) return;
    toast.warning(
      `More than is in stock: ${over.slice(0, 3).map(c => `${c.name} (${Math.max(0, lineStock(c))} left)`).join(", ")}${over.length > 3 ? "…" : ""}. ${
        to === "sale" ? "Lower the quantity or keep it a future order." : "Lower the quantity, or keep it waiting for stock."
      }`,
      { id: "future-off-stock", duration: 8000 },
    );
  }

  /** A typed quantity, kept between 1 and what's in stock. */
  function setQty(item: CartItem, value: number) {
    if (!Number.isFinite(value)) return;
    const available = lineStock(item);
    const qty = restockFuture ? Math.max(1, Math.floor(value)) : Math.max(1, Math.min(Math.floor(value), Math.max(1, available)));
    if (!restockFuture && value > available) notifyLimit(item.name, available);
    setCart(prev => prev.map(c => (lineKey(c) === lineKey(item) ? { ...c, quantity: qty } : c)));
  }

  function removeFromCart(item: CartItem) {
    if (discountOpen && discountTarget.id === lineKey(item)) setDiscountOpen(false);
    setCart(prev => prev.filter(c => lineKey(c) !== lineKey(item)));
    // The last item gone: the next order starts without this one's discount.
    if (rawCart.every(c => lineKey(c) === lineKey(item))) setOrderDiscount(null);
  }

  function fillCustomerFrom(previous: Sale) {
    const name = previous.customerName ?? "";
    const phone = previous.customerPhone ?? "";
    const address = deliveryAddress(previous.customerAddress);
    setCustomer(c => ({ name, phone: c.phone || phone, address: c.address || address, altPhone: c.altPhone || (previous.customerAltPhone ?? "") }));
    if (previous.customerId) setLinkedId(previous.customerId);
    toast.info(`Returning customer: ${name}`, { id: "returning-customer", description: previous.customer?.code });
  }

  // Repeat customers are recognised by phone, so staff don't retype their details.
  function fillReturningCustomer() {
    const phone = normalizePhone(customer.phone);
    if (!phone || customer.name.trim()) return;
    const previous = sales.find(s => s.customerName && normalizePhone(s.customerPhone) === phone);
    if (previous) fillCustomerFrom(previous);
  }

  // Someone with this name or phone already in Rulify. One phone match is them;
  // a name match (or several) is asked about, so their orders build one history.
  const matches = useMemo(
    () => findCustomerMatches(sales, { name: customer.name, phone: customer.phone }),
    [sales, customer.name, customer.phone]
  );
  const openMatches = matches.filter(m => !notSame.includes(m.customerId));
  const phoneMatches = openMatches.filter(m => m.by === "phone");
  const linkedCustomer =
    matches.find(m => m.customerId === linkedId) ??
    (phoneMatches.length === 1 ? phoneMatches[0] : null);
  const askAbout = linkedCustomer ? [] : openMatches;

  function linkCustomer(match: CustomerMatch) {
    setLinkedId(match.customerId);
    // Fill only what's still empty: a new phone or address is kept.
    setCustomer(c => ({
      name: c.name.trim() ? c.name : match.name,
      phone: c.phone.trim() ? c.phone : match.phone ?? "",
      address: c.address.trim() ? c.address : match.address ?? "",
      altPhone: c.altPhone,
    }));
  }
  function notThisCustomer(ids: string[]) {
    setNotSame(prev => [...new Set([...prev, ...ids])]);
    setLinkedId(null);
  }

  // The exchange in progress: the order it swaps from, what each of its lines can
  // still give back (not returned, not in another open exchange), and their worth.
  const exchangeSale = exchange ? sales.find(s => s.id === exchange.saleId) ?? null : null;
  const exchangeLines = useMemo(() => {
    if (!exchangeSale) return [];
    const held = unitsInOpenExchanges(sales, exchangeSale.id);
    const credits = unitCredits(exchangeSale);
    return exchangeSale.items.map(item => ({ item, can: exchangeableUnits(item, held), unitCredit: credits.get(item.id) ?? item.unitPrice }));
  }, [exchangeSale, sales]);
  const comingBack = exchange
    ? exchangeLines
        .map(l => ({ ...l, quantity: Math.min(l.can, Math.max(0, Math.floor(exchange.picked[l.item.id] ?? 0))) }))
        .filter(l => l.quantity > 0)
    : [];
  const exchangeWorth = creditFor(comingBack);

  // Fills in the exchange's customer, address and Upaya hub from the order, once, when the orders have loaded.
  useEffect(() => {
    if (!exchange || loading || exchangeFilled.current === exchange.saleId) return;
    const frame = requestAnimationFrame(() => {
      exchangeFilled.current = exchange.saleId;
      const original = sales.find(s => s.id === exchange.saleId);
      if (!original) {
        toast.error("The order being exchanged wasn't found. It may have been deleted.");
        setExchange(null);
        return;
      }
      if (rawCart.length > 0) toast.info("The cart already had items. Remove any that aren't part of this exchange.", { id: "exchange-cart" });
      const address = deliveryAddress(original.customerAddress);
      setMode(address ? "delivery" : "walkin");
      setFuture(false);
      setEditingFuture(null);
      setNoteId(null);
      setCustomer({ name: original.customerName ?? "", phone: original.customerPhone ?? "", altPhone: original.customerAltPhone ?? "", address });
      if (original.customerId) setLinkedId(original.customerId);
      const service = BATCH_COURIER_SERVICES.some(sv => sv.id === original.courierServiceId) ? (original.courierServiceId as number) : DOOR_TO_DOOR;
      setCourierService(service);
      if (address && original.courierAreaId && original.courierLocationId) {
        void chooseHub({ areaId: original.courierAreaId, locationId: original.courierLocationId, title: original.courierAreaTitle ?? "", hub: null }, service);
      }
      // One line that can come back: it's ticked, since that's almost always the one.
      const held = unitsInOpenExchanges(sales, original.id);
      const open = original.items.filter(item => exchangeableUnits(item, held) > 0);
      if (open.length === 1 && Object.keys(exchange.picked).length === 0) {
        setExchange({ saleId: original.id, picked: { [open[0].id]: exchangeableUnits(open[0], held) } });
      }
    });
    return () => cancelAnimationFrame(frame);
    // chooseHub and the cart are read once, at fill time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exchange, loading, sales]);

  /** Ticks or unticks a line of the order being exchanged (ticking takes all it can give). */
  function toggleComingBack(itemId: string, can: number) {
    setExchange(e => {
      if (!e) return e;
      const picked = { ...e.picked };
      if (picked[itemId]) delete picked[itemId];
      else picked[itemId] = can;
      return { ...e, picked };
    });
  }
  function setComingBack(itemId: string, qty: number, can: number) {
    setExchange(e => (e ? { ...e, picked: { ...e.picked, [itemId]: Math.max(0, Math.min(can, qty)) } } : e));
  }
  /** Back to a normal sale: the cart and customer stay. */
  function stopExchange() {
    setExchange(null);
    exchangeFilled.current = null;
  }

  const walkIn = mode === "walkin";
  const pr = mode === "pr";
  // PR orders may be handed over (no address) or sent like a delivery.
  const sending = mode === "delivery" || (pr && customer.address.trim() !== "");
  // A walk-in sent with Yango or Pathao: paid in full now, so nothing to charge for delivery or collect.
  const instant = walkIn && walkInVia !== "studio" ? walkInVia : null;
  const instantLabel = instantCourierLabel(instant);
  const subtotal = cart.reduce((a, c) => a + c.listPrice * c.quantity, 0);
  const discountAmount = cart.reduce((a, c) => a + Math.max(0, c.listPrice - c.unitPrice) * c.quantity, 0);
  // An exchange: the old items' worth comes off the new ones (recorded as discount). When
  // they're worth more, the difference is owed back to the customer, outside Rulify.
  const exchangeCredit = exchange ? Math.min(exchangeWorth, Math.max(0, subtotal - discountAmount)) : 0;
  const refundDue = exchange && cart.length > 0 ? Math.max(0, exchangeWorth - exchangeCredit) : 0;
  const total = subtotal - discountAmount - exchangeCredit;
  const delivery = walkIn || pr ? 0 : deliveryAmount;
  const fullTotal = total + delivery;
  // The order discount (Rs, % or a lower total typed in) comes off the items, never the
  // delivery charge, and is recorded as discount. It can't be more than the items.
  const discountOn = pr || cart.length === 0 ? null : orderDiscount;
  const totalCut = orderDiscountCut(discountOn, total, delivery);
  const grandTotal = fullTotal - totalCut;
  const totalEdit = discountOn?.kind === "total" && discountOn.base === fullTotal ? discountOn : null;
  const typedTotal = totalEdit ? parseFloat(totalEdit.value) : NaN;
  /** Sets (or with null, removes) the order discount; COD then follows the new total. */
  const changeDiscount = (d: OrderDiscount | null) => {
    setOrderDiscount(d);
    setCodOverride(null);
  };
  // QR orders are paid up front, so the rider collects nothing.
  // Walk-in picks Cash or QR; a paid-in-full delivery is recorded like a QR prepayment (nothing to collect).
  // Split: cash typed, online defaults to the rest of the total.
  const splitCashAmt = Math.max(0, parseFloat(splitCash) || 0);
  const splitOnlineTyped = parseFloat(splitOnline);
  const splitOnlineAmt = Number.isFinite(splitOnlineTyped) && splitOnlineTyped >= 0 ? splitOnlineTyped : Math.max(0, grandTotal - splitCashAmt);
  const paymentMethod: "CASH" | "QR" = walkInPay === "cash" ? "CASH" : walkInPay === "online" ? "QR" : splitCashAmt >= splitOnlineAmt ? "CASH" : "QR";
  const method: "COD" | "QR" | "CASH" = walkIn ? paymentMethod : deliveryPay === "paid" ? "QR" : "COD";
  /** What the till took, by way of paying, adding up to the recorded total `due` (change comes off the cash). */
  const walkInPayments = (due: number): PaymentPart[] => {
    const online = walkInPay === "split" ? Math.min(splitOnlineAmt, due) : walkInPay === "online" ? due : 0;
    const parts: PaymentPart[] = [];
    if (due - online > 0) parts.push({ via: "cash", amount: Math.round((due - online) * 100) / 100 });
    if (online > 0) parts.push({ via: onlineVia, amount: Math.round(online * 100) / 100 });
    return parts;
  };
  const advancePaid = !pr && deliveryPay === "partial" ? Math.max(0, parseFloat(advance) || 0) : 0;
  const codAmount = walkIn || pr || method === "QR"
    ? "0"
    : deliveryPay === "partial"
      ? Math.max(0, grandTotal - advancePaid).toFixed(2)
      : codOverride ?? grandTotal.toFixed(2);
  // Walk-in: what the customer actually handed over (cash or QR). Less than the total
  // isn't taken as a discount by itself: a typing slip would become one. Staff are asked
  // first, and a yes moves the gap into the order discount.
  const cashGiven = walkInPay === "split" ? (splitCash.trim() || splitOnline.trim() ? splitCashAmt + splitOnlineAmt : NaN) : parseFloat(cashReceived);
  const received = walkIn && Number.isFinite(cashGiven) && cashGiven >= 0 ? cashGiven : null;
  const receivedShort = !pr && received !== null && received > 0 && received < grandTotal ? Math.round((grandTotal - received) * 100) / 100 : 0;
  const amountDue = pr ? 0 : grandTotal;
  // The cart line the discount pop-up is open for (null when it's for the whole order).
  const discountLine = discountTarget.id === "order" ? null : cart.find(c => lineKey(c) === discountTarget.id) ?? null;
  const change = received !== null && received > grandTotal ? received - grandTotal : null;
  const cartUnits = cart.reduce((a, c) => a + c.quantity, 0);

  const fieldErrors: Partial<Record<"name" | "phone" | "altPhone", string>> = {
    ...(customer.name.trim() && nameProblem(customer.name) ? { name: nameProblem(customer.name)! } : {}),
    ...(customer.phone.trim() && phoneProblem(customer.phone) ? { phone: phoneProblem(customer.phone)! } : {}),
    ...(customer.altPhone.trim() && altPhoneProblem(customer.altPhone) ? { altPhone: altPhoneProblem(customer.altPhone)! } : {}),
  };

  // Today's takings for the header (Nepal date).
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kathmandu" }).format(new Date());
  const todaySales = sales.filter(s => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kathmandu" }).format(new Date(s.createdAt)) === today);
  const todayTotal = todaySales.filter(countsAsSale).reduce((sum, s) => sum + s.totalAmount + s.deliveryAmount, 0);

  /** Clears the order just completed or saved, ready for the next one. */
  function resetOrder() {
    setDeliveryPay("cod");
    setAdvance("");
    setCashReceived("");
    setCart([]);
    setCustomer(BLANK_CUSTOMER);
    setAltOpen(false);
    setLinkedId(null);
    setNotSame([]);
    setDeliveryAmount(0);
    setCodOverride(null);
    setOrderDiscount(null);
    setDiscountOpen(false);
    setEditingTotal(false);
    setWalkInPay("cash");
    setOnlineVia("mobile_banking");
    setSplitCash("");
    setSplitOnline("");
    setHub(null);
    setHubRate(null);
    setCourierService(DOOR_TO_DOOR);
    setExchange(null);
    exchangeFilled.current = null;
    setEditingFuture(null);
  }

  /**
   * Opens a saved future order here to change its items: the cart, customer,
   * delivery, payment and the Future order box are filled in as it was saved.
   */
  async function openFutureForEdit(id: string) {
    const result = await getFutureOrder(id);
    if (!result.ok) return void toast.error(result.message);
    const f = result.data;
    const sale = f.sale;
    const byId = new Map(products.map(p => [p.id, p]));
    const lines = f.lines.filter(l => byId.has(l.productId));
    resetOrder();
    setNoteId(null);
    setCart(lines.map(l => ({
      productId: l.productId, variantId: l.variantId, name: l.name, sku: byId.get(l.productId)?.sku ?? "",
      unitPrice: l.unitPrice, listPrice: l.unitPrice, quantity: l.quantity, variantLabel: l.variantLabel ?? undefined,
    })));
    setCustomer({ name: sale.customerName ?? "", phone: sale.customerPhone ?? "", altPhone: sale.customerAltPhone ?? "", address: deliveryAddress(sale.customerAddress) });
    setAltOpen(Boolean(sale.customerAltPhone));
    setLinkedId(sale.customerId ?? null);
    setMode(f.mode);
    setWalkInVia(isInstantCourier(sale.deliveryVia) ? sale.deliveryVia : "studio");
    const delivery = f.mode === "delivery" ? sale.deliveryAmount : 0;
    setDeliveryAmount(delivery);
    // Set straight, not looked up again, so the delivery charge stays as saved.
    if (sale.courierArea) setHub({ ...sale.courierArea, hub: null });
    setCourierService(BATCH_COURIER_SERVICES.some(sv => sv.id === sale.courierServiceId) ? (sale.courierServiceId as number) : DOOR_TO_DOOR);
    if (f.mode === "walkin") setWalkInPay(sale.paymentMethod === "QR" ? "online" : "cash");
    if (f.mode === "delivery") {
      if (sale.paymentMethod === "QR") setDeliveryPay("paid");
      else if (sale.partial && f.advance > 0) {
        setDeliveryPay("partial");
        setAdvance(String(f.advance));
      } else if (Math.abs(sale.codAmount - (sale.totalAmount + delivery)) > 0.004) setCodOverride(String(sale.codAmount));
    }
    // Lines are saved at full price with every cut in the discount, so the discount comes back in Rs.
    const goods = lines.reduce((n, l) => n + l.unitPrice * l.quantity, 0);
    const cut = Math.round((goods - sale.totalAmount) * 100) / 100;
    if (f.mode !== "pr" && sale.discount > 0 && lines.length === f.lines.length && cut > 0) {
      setOrderDiscount({ kind: "rs", value: String(cut) });
    }
    setFuture(true);
    setFutureKind(f.kind);
    setSendOn(f.sendOn ?? "");
    setEditingFuture({
      id: f.id,
      customerName: sale.customerName ?? "the customer",
      sendOn: f.sendOn,
      aside: f.lines.filter(l => l.setAside > 0).map(l => ({ productId: l.productId, variantId: l.variantId, units: l.setAside })),
    });
    if (lines.length < f.lines.length) toast.warning("An item in it was removed from the catalog, so it isn't in the cart. Check the total before saving.", { duration: 8000 });
    else toast.info(`Editing ${sale.customerName ?? "the customer"}'s future order. Change the items, then save.`, { id: "future-edit" });
  }

  // Opens the future order named in the link once the products have loaded.
  useEffect(() => {
    if (!futureToOpen || loading) return;
    const id = futureToOpen;
    const frame = requestAnimationFrame(() => {
      setFutureToOpen(null);
      void openFutureForEdit(id);
    });
    return () => cancelAnimationFrame(frame);
    // openFutureForEdit reads the products once, when they're in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [futureToOpen, loading]);

  /** Leaves the future order as it was and clears the POS. */
  function stopEditingFuture() {
    resetOrder();
    setFuture(false);
    setFutureKind("restock");
    setSendOn("");
    toast.info("Stopped editing. The future order is unchanged.", { id: "future-edit" });
  }

  /** The order is saved: tick off the note it was entered from, and put the note away. */
  function finishNote() {
    if (!noteId) return;
    setNoteId(null);
    void tickOffNote(noteId);
  }

  async function handleCheckout() {
    if (cart.length === 0) return;
    if (fieldErrors.name) return void toast.error(fieldErrors.name);
    if (fieldErrors.phone) return void toast.error(fieldErrors.phone);
    if (fieldErrors.altPhone) return void toast.error(fieldErrors.altPhone);
    const cod = parseFloat(codAmount) || 0;
    if (exchange) {
      if (!exchangeSale) return void toast.error("The order being exchanged wasn't found. Stop the exchange, or open it again from the order.");
      if (comingBack.length === 0) return void toast.error("Tick the item the customer is sending back.");
    }
    // A future order is looked up by whose it is when it's sent.
    if (future && !customer.name.trim()) return void toast.error("Enter who the future order is for.");
    if (scheduled) {
      if (!sendOn) return void toast.error("Choose the date the customer wants it sent.");
      const keptDate = editingFuture !== null && sendOn === editingFuture.sendOn;
      if (sendOn <= nepalToday() && !keptDate) return void toast.error("Choose a date after today. To send it today, untick Future order.");
      const over = cart.filter(c => c.quantity > lineStock(c));
      if (over.length) {
        return void toast.error(`Not enough in stock to set aside: ${over.slice(0, 3).map(c => `${c.name} (${Math.max(0, lineStock(c))} left)`).join(", ")}. Lower the quantity, or save it as waiting for stock.`);
      }
    }
    if (pr) {
      if (!customer.name.trim()) return void toast.error("Enter who the PR order is for.");
    } else if (walkIn) {
      if (received === 0) return void toast.error("Amount received can't be 0.");
      if (receivedShort > 0) return void toast.error(`${formatNPR(receivedShort)} less than the total was received. Make it a discount, or fix the amount.`);
    } else {
      if (!customer.name.trim()) return void toast.error("Customer name is required.");
      if (!customer.phone.trim()) return void toast.error("Phone number is required.");
      if (!customer.address.trim()) return void toast.error("Delivery address is required.");
      if (deliveryPay === "partial" && (advancePaid <= 0 || advancePaid >= grandTotal)) {
        return void toast.error("Enter the advance paid: more than 0 and less than the total.");
      }
      if (deliveryPay === "cod" && cod <= 0) return void toast.error("COD amount is required.");
    }
    // Every Upaya delivery needs its hub location, booked now or later (and future orders too,
    // so they can be sent once moved to the orders). Booking now also needs a mobile number.
    if (sending && upayaEnabled && !pr && !hub) return void toast.error("Choose the Upaya hub location for this delivery.");
    const booking = !future && sending && upayaEnabled && bookUpaya;
    if (booking) {
      if (!hub) return void toast.error("Choose the Upaya hub location for this delivery.");
      if (!courierMobile(customer.phone)) return void toast.error("Upaya needs a 10-digit mobile number (98…) to book this delivery.");
    }

    const payload = {
      customerName: customer.name.trim() || undefined,
      customerPhone: customer.phone.trim() || undefined,
      customerAltPhone: customer.altPhone.trim() || undefined,
      customerAddress: walkIn && !instant ? undefined : customer.address.trim() || undefined,
      items: cart.map(c => ({ productId: c.productId, quantity: c.quantity, unitPrice: c.listPrice, variantId: c.variantId ?? null })),
      discount: discountAmount + exchangeCredit + totalCut,
      deliveryAmount: delivery,
      codAmount: walkIn || pr ? 0 : cod,
      totalAmount: total - totalCut,
      paymentMethod: method,
      payments: walkIn && !pr ? walkInPayments(total - totalCut) : null,
      walkIn,
      partial: !walkIn && !pr && deliveryPay === "partial",
      courierArea: sending && hub ? { areaId: hub.areaId, locationId: hub.locationId, title: hub.title } : null,
      courierServiceId: sending ? courierService : null,
      pr,
      deliveryVia: instant,
      customerId: linkedCustomer?.customerId ?? null,
      // The shop being sold from; under "All shops", the cart's products' shop.
      brand: shop !== "all" ? shop : shopOfProducts(products.filter(p => cart.some(c => c.productId === p.id))),
      ...(exchange && { exchangeOf: { saleId: exchange.saleId, items: comingBack.map(l => ({ itemId: l.item.id, quantity: l.quantity })) } }),
    };

    setSubmitting(true);
    setCourierBooking(null);

    if (future) {
      const saved = await mutate(
        () => createFutureOrder({ sale: payload, mode, advance: advancePaid, kind: futureKind, ...(scheduled && { sendOn }), ...(editingFuture && { replaceId: editingFuture.id }) }),
        {
          success: r => r.replaced
            ? `Future order for ${r.customerName} updated.${r.setAside > 0 && !r.sendOn ? ` ${r.setAside} set aside${r.waiting ? `, ${r.waiting} waiting for stock` : ""}.` : ""}`
            : r.sendOn
            ? `Future order saved for ${r.customerName}, to send on ${sendOnLabel(r.sendOn)}. Its stock is set aside.`
            : r.setAside === 0
              ? `Future order saved for ${r.customerName}. It's waiting in Customers & Orders → Future orders.`
              : r.waiting === 0
                ? `Future order saved for ${r.customerName}. Everything was in stock and is set aside.`
                : `Future order saved for ${r.customerName}. ${r.setAside} in stock ${r.setAside === 1 ? "is" : "are"} set aside; ${r.waiting} waiting for stock.`,
        },
      );
      setSubmitting(false);
      if (!saved.ok) {
        // Stock may have changed under the cart since it loaded.
        await refetch({ quiet: true });
        return;
      }
      resetOrder();
      setFuture(false);
      setFutureKind("restock");
      setSendOn("");
      finishNote();
      // An edit: back to the future orders, where it came from.
      if (saved.data.replaced) return void router.push("/customers?future=1");
      // It took stock (all of it, or what was in): the cards should show what's left.
      if (saved.data.setAside > 0) await refetch({ quiet: true });
      return;
    }

    const result = await mutate(() => createSale(payload), {
      success: sale => {
        const who = sale.customerName?.trim();
        if (sale.kind === "pr") return `PR order ${sale.invoiceNumber} recorded for ${who}.`;
        const swap = exchangeOf(sale);
        if (swap) {
          return swap.receivedAt
            ? `Exchange ${sale.invoiceNumber} done${who ? ` for ${who}` : ""}: the old item is back in stock.`
            : `Exchange ${sale.invoiceNumber} added for ${who}${sale.codAmount > 0 ? ` · COD ${formatNPR(sale.codAmount)}` : ""}. Tick the old item received on the order when it's back.`;
        }
        if (walkIn) return `Sale ${sale.invoiceNumber} completed${who ? ` for ${who}` : ""} · ${formatNPR(sale.totalAmount)}.`;
        return `Order ${sale.invoiceNumber} added for ${who} · ${sale.paymentMethod === "COD" ? `COD ${formatNPR(sale.codAmount)}` : "paid"}.`;
      },
    });
    setSubmitting(false);

    if (!result.ok) {
      // Stock may have changed under this cart, so the cards should reflect it.
      // Quiet, because the failure has already been reported once.
      await refetch({ quiet: true });
      return;
    }

    setLastSale(result.data);
    setReceiptExtras({
      walkIn,
      cashReceived: received,
      deliveryPay: walkIn || pr ? null : deliveryPay,
      advance: advancePaid,
    });
    setShowReceipt(true);
    const bookedService = courierService;
    resetOrder();
    finishNote();

    // The sale is saved; now book it with Upaya. A failure leaves the sale as it
    // is, and it can be booked later from the customer's order.
    if (booking) {
      setCourierBooking({ state: "booking", text: "Booking with Upaya…" });
      const booked = await bookSaleWithUpaya(result.data.id, bookedService).catch(() => null);
      if (booked?.ok) {
        const text = `Booked · tracking ${booked.data.trackingCode}`;
        setCourierBooking({ state: "booked", text });
        toast.success(`${result.data.invoiceNumber} booked with Upaya (tracking ${booked.data.trackingCode}).`);
      } else {
        const reason = booked && !booked.ok ? booked.message : "Could not reach the server.";
        setCourierBooking({ state: "failed", text: `Not booked: ${reason}` });
        toast.error(`Sale saved, but Upaya didn't take it: ${reason} Book it from Customers → this order.`, { duration: 10000 });
      }
    }
    await refetch();
  }

  return (
<>
      <div className="space-y-5 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">POS &amp; Sales Terminal</h1>
          <p className="text-xs text-muted-foreground mt-0.5">Tap or scan products, fill in the customer, then take payment.</p>
        </div>
        {!loading && (
          <div className="flex gap-2">
            <div className="rounded-xl border border-border/80 bg-card px-4 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Sales today</p>
              <p className="text-lg font-extrabold leading-tight">{todaySales.filter(s => s.kind !== "pr" && !isExchangeOrder(s)).length}</p>
            </div>
            <div className="rounded-xl border border-border/80 bg-card px-4 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Taken today</p>
              <p className="text-lg font-extrabold leading-tight">{formatNPR(todayTotal)}</p>
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[19rem_minmax(0,1fr)_20rem] xl:grid-cols-[22rem_minmax(0,1fr)_23rem] gap-4 items-start">
        {/* LEFT: Customer & payment. Phones stack the three columns in the same
            order as a computer: details, then products, then the cart. */}
        <div className="lg:sticky lg:top-0 min-w-0">
          {exchange && (
            <section aria-label="Exchange" className="mb-3 rounded-2xl border border-teal-300 bg-teal-50 p-3 shadow-sm dark:border-teal-800/60 dark:bg-teal-950/30">
              <div className="flex items-start justify-between gap-2">
                <p className="flex min-w-0 items-center gap-1.5 text-[13px] font-bold text-teal-950 dark:text-teal-50">
                  <ArrowLeftRight size={14} className="shrink-0" />
                  <span className="truncate">Exchange for {exchangeSale ? <span className="font-mono">{exchangeSale.invoiceNumber}</span> : "an order"}</span>
                </p>
                <button
                  type="button"
                  onClick={stopExchange}
                  aria-label="Stop the exchange (keeps the cart)"
                  title="Stop the exchange (keeps the cart)"
                  className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-teal-900 hover:bg-teal-100 dark:text-teal-100 dark:hover:bg-teal-900/40"
                >
                  <X size={14} />
                </button>
              </div>
              <p className="mt-1 text-[11px] text-teal-900 dark:text-teal-100">
                Tick what the customer is sending back, then add the replacement from the products. Its price is credited; the customer pays the delivery.
                {" "}{sending ? "Upaya's rider collects the old item when delivering the new one." : "Walk-in: the old item is handed back now and goes straight into stock."}
              </p>
              {!exchangeSale ? (
                <p className="mt-2 text-[11px] text-teal-900 dark:text-teal-100">{loading ? "Loading the order…" : "That order wasn't found."}</p>
              ) : (
                <ul className="mt-2 divide-y divide-teal-200/70 overflow-hidden rounded-xl border border-teal-200 bg-card dark:divide-teal-900/50 dark:border-teal-900/50">
                  {exchangeLines.map(({ item, can, unitCredit }) => {
                    const qty = Math.min(can, exchange.picked[item.id] ?? 0);
                    const options = itemOptionsText(item);
                    const product = products.find(p => p.id === item.productId);
                    return (
                      <li key={item.id} className={cn("flex items-center gap-2.5 px-3 py-2", can === 0 && "opacity-55")}>
                        <input
                          type="checkbox"
                          checked={qty > 0}
                          disabled={can === 0}
                          onChange={() => toggleComingBack(item.id, can)}
                          aria-label={`${item.product.name}${options ? ` (${options})` : ""} is coming back`}
                          className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-xs font-semibold text-foreground">{item.product.name}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {can === 0 ? [options, "already returned or in another exchange"].filter(Boolean).join(" · ") : [options, `${formatNPR(unitCredit)} each`].filter(Boolean).join(" · ")}
                          </p>
                          {qty > 0 && product && (
                            <button
                              type="button"
                              onClick={() => addToCart(product)}
                              className="mt-1 text-[11px] font-semibold text-primary underline underline-offset-2 hover:no-underline dark:text-red-400"
                            >
                              {product.variants.length > 0 ? `Pick the new ${pickAxes(product)}` : "Add the replacement"}
                            </button>
                          )}
                        </div>
                        {can > 1 && qty > 0 && (
                          <div className="flex shrink-0 items-center gap-1">
                            <button type="button" onClick={() => setComingBack(item.id, qty - 1, can)} disabled={qty <= 1} aria-label={`One fewer ${item.product.name} coming back`} className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted hover:bg-muted/70 disabled:opacity-40"><Minus size={11} /></button>
                            <span className="w-9 text-center text-xs font-bold" aria-live="polite">{qty}/{can}</span>
                            <button type="button" onClick={() => setComingBack(item.id, qty + 1, can)} disabled={qty >= can} aria-label={`One more ${item.product.name} coming back`} className="flex h-7 w-7 items-center justify-center rounded-lg bg-muted hover:bg-muted/70 disabled:opacity-40"><Plus size={11} /></button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {exchangeWorth > 0 && (
                <p className="mt-2 flex justify-between text-[12px] font-bold text-teal-950 dark:text-teal-50">
                  <span>Credit for what comes back</span><span>{formatNPR(exchangeWorth)}</span>
                </p>
              )}
            </section>
          )}
          {noteId && (
            <NoteReference
              noteId={noteId}
              customer={customer}
              onFill={(field, value) => setCustomer(c => ({ ...c, [field]: value }))}
              onClose={() => setNoteId(null)}
            />
          )}
          <div className="bg-card border border-border/80 rounded-2xl shadow-sm p-4 space-y-2.5">
              {/* Sale type */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted" role="radiogroup" aria-label="Sale type">
                {([
                  { value: "walkin", label: "Walk-in", icon: Store, title: "Sold over the counter, paid now" },
                  { value: "delivery", label: "Delivery", icon: Truck, title: "Sent to the customer" },
                  { value: "pr", label: "PR", icon: Gift, title: "Given free for promotion: stock goes out, no money in" },
                ] as const).map(option => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={mode === option.value}
                    onClick={() => setMode(option.value)}
                    disabled={exchange !== null && option.value === "pr"}
                    title={exchange !== null && option.value === "pr" ? "An exchange can't be a PR order" : option.title}
                    className={cn("flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold rounded-lg transition-all disabled:cursor-not-allowed disabled:opacity-40", mode === option.value ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground")}
                  >
                    <option.icon size={12} /> {option.label}
                  </button>
                ))}
              </div>

              {/* Walk-in: picked up at the studio, or sent with Yango or Pathao (paid up front, so no delivery charge or COD) */}
              {walkIn && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted" role="radiogroup" aria-label="How the walk-in order leaves">
                    {([
                      { value: "studio", label: "Studio", icon: Store, title: "Handed over at the studio" },
                      ...INSTANT_COURIERS.map(c => ({ value: c.value, label: c.label, icon: Zap, title: `Paid now and sent with ${c.label}` })),
                    ] satisfies { value: WalkInVia; label: string; icon: typeof Store; title: string }[]).map(option => (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={walkInVia === option.value}
                        onClick={() => setWalkInVia(option.value)}
                        title={option.title}
                        className={cn("flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-semibold rounded-lg transition-all", walkInVia === option.value ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground")}
                      >
                        <option.icon size={12} /> {option.label}
                      </button>
                    ))}
                  </div>
                  {instant && (
                    <p className="text-[11px] text-muted-foreground">Paid in full now. Book the {instantLabel} ride yourself; no delivery charge or COD is added.</p>
                  )}
                </div>
              )}

              {pr && (
                <p className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-[12px] text-primary dark:border-primary/30 dark:bg-primary/10 dark:text-red-300">
                  <Gift size={14} className="mt-0.5 shrink-0" />
                  <span>Given free for promotion. Stock goes out, nothing is charged, and it isn&apos;t counted as a sale. Leave the address empty if it&apos;s handed over.</span>
                </p>
              )}

              {/* Future order: taken now, sent later. Waiting for stock, or on the customer's date. Not for exchanges. */}
              {!exchange && (
              <div
                className={cn(
                  "rounded-xl border transition-colors",
                  future ? "border-amber-300 bg-amber-50 dark:border-amber-800/60 dark:bg-amber-950/30" : "border-border bg-muted/40 hover:border-primary/30"
                )}
              >
                {editingFuture && (
                  <div className="flex items-start gap-2 border-b border-amber-200 px-3 py-2.5 text-[12px] text-amber-900 dark:border-amber-900/50 dark:text-amber-100">
                    <Pencil size={13} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      Editing <span className="font-bold">{editingFuture.customerName}</span>&apos;s future order. Saving replaces it
                      {editingFuture.aside.length > 0 ? "; the stock it set aside counts as in stock here." : "."}
                    </span>
                    <button type="button" onClick={stopEditingFuture} className="shrink-0 rounded-md px-1.5 py-0.5 font-semibold underline-offset-2 hover:underline">
                      Stop editing
                    </button>
                  </div>
                )}
                <label className={cn("flex items-start gap-2.5 px-3 py-2.5", editingFuture ? "cursor-default" : "cursor-pointer")}>
                  <input
                    type="checkbox"
                    disabled={editingFuture !== null}
                    title={editingFuture ? "This is a future order being edited. Use Stop editing to leave it." : undefined}
                    checked={future}
                    onChange={e => {
                      const on = e.target.checked;
                      setFuture(on);
                      // Back to a normal sale (or a scheduled order): lines beyond today's stock can't go.
                      if (!on) warnIfOverStock("sale");
                      else if (futureKind === "scheduled") warnIfOverStock("scheduled");
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
                  />
                  <span className="min-w-0 text-[12px]">
                    <span className={cn("flex items-center gap-1.5 font-semibold", future ? "text-amber-900 dark:text-amber-100" : "text-foreground")}>
                      <CalendarClock size={13} /> Future order · send later
                    </span>
                    <span className={cn("block text-[11px]", future ? "text-amber-800 dark:text-amber-200" : "text-muted-foreground")}>
                      {!future
                        ? "For items you'll restock, or a parcel the customer wants on a later date."
                        : scheduled
                          ? "In stock, sent on the customer's date. The stock is set aside now so nobody else gets it. Not a sale until you move it to the orders."
                          : "Any size or colour, even sold out. What's in stock is set aside now; the rest waits for restock. Not a sale until you move it to the orders."}
                    </span>
                  </span>
                </label>

                {future && (
                  <div className="space-y-2 px-3 pb-3">
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-amber-100/80 p-1 dark:bg-amber-900/30" role="radiogroup" aria-label="Kind of future order">
                      {([
                        { value: "restock", label: "Waiting for stock", icon: Hourglass },
                        { value: "scheduled", label: "Customer's date", icon: CalendarDays },
                      ] as const).map(option => (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={futureKind === option.value}
                          onClick={() => {
                            setFutureKind(option.value);
                            if (option.value === "scheduled") warnIfOverStock("scheduled");
                          }}
                          className={cn(
                            "flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-[11px] font-semibold transition-all",
                            futureKind === option.value ? "bg-card text-foreground shadow-sm" : "text-amber-900 hover:bg-card/50 dark:text-amber-100"
                          )}
                        >
                          <option.icon size={12} /> {option.label}
                        </button>
                      ))}
                    </div>
                    {scheduled && (
                      <div>
                        <label htmlFor="future-send-on" className="mb-1 block text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                          Send on <span aria-hidden>*</span>
                        </label>
                        <input
                          id="future-send-on"
                          type="date"
                          value={sendOn}
                          min={addDays(nepalToday(), 1)}
                          max={addDays(nepalToday(), MAX_DAYS_AHEAD)}
                          onChange={e => setSendOn(e.target.value)}
                          required
                          className="w-full rounded-xl border border-amber-300 bg-card px-3 py-2 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 sm:text-xs dark:border-amber-800/60"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}

              <p className="pt-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {pr ? "Given to" : "Customer"}{walkIn && <span className="font-medium normal-case tracking-normal"> · optional</span>}
              </p>
              <div className="grid grid-cols-1 gap-2.5">
                {CUSTOMER_FIELDS.filter(field => !(walkIn && !instant && field.key === "address")).map(field => {
                  // Delivery needs everything; PR needs only the name; walk-in needs nothing.
                  const required = mode === "delivery" || (pr && field.key === "name");
                  const placeholder = pr && field.key === "name" ? "Name (e.g. the influencer)" : field.placeholder;
                  return (
                  <div key={field.key}>
                  <div className="relative">
                    <field.icon size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input
                      required={required}
                      type={field.type}
                      value={customer[field.key]}
                      onChange={e => setCustomer(c => ({ ...c, [field.key]: e.target.value }))}
                      placeholder={required ? `${placeholder} *` : `${placeholder} (optional)`}
                      aria-label={field.label}
                      onBlur={field.key === "phone" ? fillReturningCustomer : undefined}
                      inputMode={field.key === "phone" ? "tel" : undefined}
                      aria-invalid={field.key !== "address" && Boolean(fieldErrors[field.key]) || undefined}
                      className={cn(smallField, "py-2", field.key === "phone" && !showAlt && "pr-10", field.key !== "address" && fieldErrors[field.key] && "border-red-400 focus:ring-red-200")}
                    />
                    {field.key === "phone" && !showAlt && (
                      <button
                        type="button"
                        onClick={() => { setAltOpen(true); requestAnimationFrame(() => altInput.current?.focus()); }}
                        title="Add an alternative number"
                        aria-label="Add an alternative number"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 grid h-6 w-6 place-items-center rounded-lg text-muted-foreground hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                      >
                        <Plus size={14} />
                      </button>
                    )}
                  </div>
                  {field.key !== "address" && fieldErrors[field.key] && (
                    <p className="mt-1 text-[11px] font-medium text-red-600">{fieldErrors[field.key]}</p>
                  )}
                  {field.key === "phone" && showAlt && (
                    <div className="mt-2.5">
                      <div className="relative">
                        <Phone size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                        <input
                          ref={altInput}
                          type="tel"
                          inputMode="tel"
                          value={customer.altPhone}
                          onChange={e => setCustomer(c => ({ ...c, altPhone: e.target.value }))}
                          placeholder="Alternative number (optional)"
                          aria-label="Alternative number"
                          aria-invalid={Boolean(fieldErrors.altPhone) || undefined}
                          className={cn(smallField, "py-2 pr-10", fieldErrors.altPhone && "border-red-400 focus:ring-red-200")}
                        />
                        <button
                          type="button"
                          onClick={() => { setCustomer(c => ({ ...c, altPhone: "" })); setAltOpen(false); }}
                          title="Remove the alternative number"
                          aria-label="Remove the alternative number"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 grid h-6 w-6 place-items-center rounded-lg text-muted-foreground hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-200 dark:hover:bg-red-950/40"
                        >
                          <X size={14} />
                        </button>
                      </div>
                      {fieldErrors.altPhone && <p className="mt-1 text-[11px] font-medium text-red-600">{fieldErrors.altPhone}</p>}
                    </div>
                  )}
                  </div>
                  );
                })}
              </div>

              {/* Same person as an existing customer? Then this order joins their history. */}
              {linkedCustomer ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                  <UserCheck size={15} className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                  <div className="min-w-0 flex-1 text-[12px] text-emerald-900 dark:text-emerald-100">
                    <p className="font-semibold">
                      {linkedCustomer.name} <span className="font-mono text-[11px] font-normal opacity-80">{linkedCustomer.code}</span>
                    </p>
                    <p className="text-[11px] opacity-90">
                      {linkedCustomer.orders} earlier order{linkedCustomer.orders === 1 ? "" : "s"}
                      {linkedCustomer.by === "phone" && linkedId !== linkedCustomer.customerId ? " · same phone" : ""}. This order goes into their history.
                    </p>
                  </div>
                  {/* A typed phone that matches is the same customer anyway; a link staff picked can be undone. */}
                  {linkedId === linkedCustomer.customerId && (
                    <button
                      type="button"
                      onClick={() => notThisCustomer([linkedCustomer.customerId])}
                      className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/40"
                    >
                      Not them
                    </button>
                  )}
                </div>
              ) : askAbout.length > 0 && (
                <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-3 dark:border-sky-900/50 dark:bg-sky-950/30">
                  <div className="text-[12px] text-sky-900 dark:text-sky-100">
                    <p className="flex items-center gap-1.5 font-semibold"><Users size={13} /> Is this the same person?</p>
                    <p className="text-[11px] opacity-90">
                      {askAbout.length === 1 ? "A customer" : `${askAbout.length} customers`} with this {askAbout.some(m => m.by === "phone") ? "phone or name" : "name"} already {askAbout.length === 1 ? "has" : "have"} orders. Pick them to keep one history.
                    </p>
                  </div>
                  <ul className="space-y-1.5">
                    {askAbout.map(m => (
                      <li key={m.customerId}>
                        <button
                          type="button"
                          onClick={() => linkCustomer(m)}
                          className="flex w-full items-center gap-3 rounded-lg border border-sky-200 bg-card px-3 py-2 text-left transition-colors hover:border-primary/50 hover:bg-primary/5 dark:border-sky-900/50"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs font-semibold text-foreground">
                              {m.name}
                              <span className="font-mono text-[10.5px] font-normal text-muted-foreground">{m.code}</span>
                              <span className="rounded bg-muted px-1.5 text-[10px] font-semibold text-muted-foreground">Same {m.by}</span>
                            </span>
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {[m.phone, m.address, `${m.orders} order${m.orders === 1 ? "" : "s"}`, `last ${new Date(m.lastOrderAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                          <span className="shrink-0 rounded-md bg-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground">Same person</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => notThisCustomer(askAbout.map(m => m.customerId))}
                    className="text-[11px] font-semibold text-sky-800 underline-offset-2 hover:underline dark:text-sky-300"
                  >
                    No, this is someone new
                  </button>
                </div>
              )}

              {/* Upaya courier: the hub location, and booking on "Complete Sale" */}
              {sending && upayaEnabled && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      <Truck size={11} /> Upaya courier
                    </p>
                    <label className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bookUpaya}
                        onChange={e => setBookUpaya(e.target.checked)}
                        className="h-3.5 w-3.5 accent-primary cursor-pointer"
                      />
                      Book on complete
                    </label>
                  </div>
                  <div role="radiogroup" aria-label="Upaya delivery service" className="grid grid-cols-2 gap-2">
                    {BATCH_COURIER_SERVICES.map(sv => {
                      const on = courierService === sv.id;
                      return (
                        <button
                          key={sv.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => {
                            if (on) return;
                            setCourierService(sv.id);
                            if (hub) void chooseHub(hub, sv.id); // re-price for this service
                          }}
                          className={cn(
                            "flex flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-left transition-all",
                            on ? "border-primary/50 bg-primary/10" : "border-border bg-muted hover:border-primary/30"
                          )}
                        >
                          <span className={cn("text-xs font-semibold", on ? "text-primary" : "text-foreground")}>{sv.label}</span>
                          <span className="text-[10.5px] leading-tight text-muted-foreground">
                            {sv.id === DOOR_TO_DOOR ? "Rider brings it to the customer" : "Customer collects it at Upaya's branch"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <UpayaHubPicker value={hub} onChange={area => chooseHub(area)} address={customer.address} />
                  {hub && hubRate?.state === "loading" && <p className="text-[11px] text-muted-foreground">Getting Upaya&apos;s delivery charge…</p>}
                  {hub && hubRate?.state === "set" && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400">Upaya {serviceLabel} charge {formatNPR(hubRate.charge ?? 0)} filled in as Delivery. You can still change it.</p>
                  )}
                  {hub && hubRate?.state === "none" && (
                    <p className="text-[11px] text-amber-600">Upaya has no {serviceLabel} price for this hub right now. Enter the delivery charge yourself.</p>
                  )}
                  {bookUpaya && customer.phone.trim() && !courierMobile(customer.phone) && (
                    <p className="text-[11px] font-medium text-amber-600">Upaya needs a 10-digit mobile number (98…) to book.</p>
                  )}
                  {!bookUpaya && (
                    <p className="text-[11px] text-muted-foreground">Not booked now. Send it later from Customers & Orders (Send to Upaya).</p>
                  )}
                </div>
              )}

              {!pr && (<>
              <p className="pt-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Payment</p>
              <div className={cn("grid gap-2", walkIn ? "grid-cols-1" : "grid-cols-2")}>
                {walkIn && walkInPay === "split" && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold text-muted-foreground">Cash</span>
                      <span className="relative block">
                        <Banknote size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                        <input ref={receivedInput} type="number" inputMode="decimal" min={0} step="0.01" value={splitCash} onChange={e => setSplitCash(e.target.value)} onFocus={() => setReceivedFocused(true)} onBlur={() => setReceivedFocused(false)} placeholder="0" className={smallField} />
                      </span>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold text-muted-foreground">{PAY_VIA_LABEL[onlineVia]}</span>
                      <span className="relative block">
                        <QrCode size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                        <input type="number" inputMode="decimal" min={0} step="0.01" value={splitOnline} onChange={e => setSplitOnline(e.target.value)} onFocus={() => setReceivedFocused(true)} onBlur={() => setReceivedFocused(false)} placeholder={Math.max(0, grandTotal - splitCashAmt).toFixed(0)} className={smallField} />
                      </span>
                    </label>
                    <p className="col-span-2 text-[11px] text-muted-foreground">
                      {formatNPR(splitCashAmt)} cash + {formatNPR(splitOnlineAmt)} {PAY_VIA_LABEL[onlineVia]} = {formatNPR(splitCashAmt + splitOnlineAmt)} of {formatNPR(grandTotal)}
                    </p>
                  </div>
                )}
                {walkIn && walkInPay !== "split" && (
                  <label className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      {walkInPay === "online" ? `${PAY_VIA_LABEL[onlineVia]} amount received` : "Cash received"}
                    </span>
                    <span className="relative block">
                      <Banknote size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <input ref={receivedInput} type="number" inputMode="decimal" min={0} step="0.01" value={cashReceived} onChange={e => setCashReceived(e.target.value)} onFocus={() => setReceivedFocused(true)} onBlur={() => setReceivedFocused(false)} placeholder={grandTotal.toFixed(0)} className={cn(smallField, receivedShort > 0 && !receivedFocused && "border-amber-400")} />
                    </span>
                  </label>
                )}
                {/* Less than the total received: asked, never taken as a discount by itself. */}
                {walkIn && receivedShort > 0 && !receivedFocused && (
                  <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100">
                    <p><strong>{formatNPR(receivedShort)} less than the total.</strong> Was that a discount?</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => changeDiscount({ kind: "rs", value: String(Math.round((totalCut + receivedShort) * 100) / 100) })}
                        className="h-8 rounded-lg bg-foreground px-3 text-[11px] font-bold text-background hover:opacity-90"
                      >
                        Yes, make it a discount
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (walkInPay === "split") { setSplitCash(""); setSplitOnline(""); } else setCashReceived("");
                          receivedInput.current?.focus();
                        }}
                        className="h-8 rounded-lg border border-amber-300 bg-background px-3 text-[11px] font-semibold text-foreground hover:bg-muted dark:border-amber-900/60"
                      >
                        No, fix the amount
                      </button>
                    </div>
                  </div>
                )}
                {!walkIn && (<>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-muted-foreground">Delivery</span>
                  <span className="relative block">
                    <Truck size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input type="number" inputMode="decimal" min={0} step="0.01" value={deliveryAmount || ""} onChange={e => setDeliveryAmount(Math.max(0, parseFloat(e.target.value) || 0))} placeholder="0" className={smallField} />
                  </span>
                </label>
                {deliveryPay === "partial" && (
                  <label className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">Advance paid *</span>
                    <span className="relative block">
                      <Banknote size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <input type="number" inputMode="decimal" min={0} step="0.01" value={advance} onChange={e => setAdvance(e.target.value)} placeholder="0" className={smallField} />
                    </span>
                  </label>
                )}
                {deliveryPay === "cod" && (
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-muted-foreground">COD *</span>
                  <span className="relative block">
                    <Receipt size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input
                      required
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      value={codAmount}
                      onChange={e => setCodOverride(e.target.value)}
                      title="Cash the customer pays on delivery. Defaults to the total, but can be overridden."
                      className={smallField}
                    />
                  </span>
                </label>
                )}
                </>)}
              </div>

              {/* Payment Method */}
              {walkIn ? (
                <div className="flex items-center gap-2" role="radiogroup" aria-label="Payment method">
                  {([
                    { value: "cash", label: "Cash", icon: Banknote },
                    { value: "online", label: "Online", icon: QrCode },
                    { value: "split", label: "Cash + online", icon: Receipt },
                  ] as const).map(option => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={walkInPay === option.value}
                      onClick={() => setWalkInPay(option.value)}
                      className={cn("flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold rounded-xl border transition-all", walkInPay === option.value ? "bg-primary/10 border-primary/40 text-primary dark:text-red-400" : "bg-muted border-border text-muted-foreground hover:text-foreground")}
                    >
                      <option.icon size={12} /> {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {walkIn && walkInPay !== "cash" && (
                <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Paid online by">
                  <span className="text-[11px] font-semibold text-muted-foreground">Online by</span>
                  {ONLINE_VIAS.map(via => (
                    <button
                      key={via}
                      type="button"
                      role="radio"
                      aria-checked={onlineVia === via}
                      onClick={() => setOnlineVia(via)}
                      className={cn("flex-1 px-3 py-2 text-xs font-semibold rounded-xl border transition-all", onlineVia === via ? "bg-primary/10 border-primary/40 text-primary dark:text-red-400" : "bg-muted border-border text-muted-foreground hover:text-foreground")}
                    >
                      {PAY_VIA_LABEL[via]}
                    </button>
                  ))}
                </div>
              )}
              {!walkIn && (
                <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Payment status">
                  {([
                    { value: "cod", label: "Full COD", icon: Truck },
                    { value: "partial", label: "Partially paid", icon: Banknote },
                    { value: "paid", label: "Fully paid", icon: CheckCircle },
                  ] as const).map(option => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={deliveryPay === option.value}
                      onClick={() => setDeliveryPay(option.value)}
                      className={cn("flex flex-col items-center justify-center gap-1 px-2 py-2.5 text-[12px] font-semibold rounded-xl border transition-all", deliveryPay === option.value ? "bg-primary/10 border-primary/40 text-primary dark:text-red-400" : "bg-muted border-border text-muted-foreground hover:text-foreground")}
                    >
                      <option.icon size={13} /> {option.label}
                    </button>
                  ))}
                </div>
              )}
              </>)}
          </div>
        </div>

        {/* MIDDLE: Product Catalog */}
        <div className="min-w-0 space-y-3">
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={searchRef}
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="Search or scan a product or customer…"
                aria-label="Search products or scan a barcode"
                aria-keyshortcuts="/"
                className="w-full pl-8 pr-3 lg:pr-10 py-2.5 text-sm rounded-xl border border-border bg-card focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
              {/* The "/" shortcut is for keyboards: shown on computers only. */}
              <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded bg-muted px-1.5 py-0.5 font-sans text-[11px] font-semibold text-muted-foreground lg:block">/</kbd>
            </div>
          </div>

          {/* Categories: one tap instead of a dropdown */}
          <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="radiogroup" aria-label="Filter by category">
            {[{ id: "all", name: "All" }, ...categories].map(c => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={catFilter === c.id}
                onClick={() => setCatFilter(c.id)}
                className={cn(
                  "shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all",
                  catFilter === c.id ? "bg-primary text-primary-foreground border-primary" : "bg-card border-border/80 text-muted-foreground hover:text-foreground"
                )}
              >
                {c.name}
              </button>
            ))}
          </div>

          {discountsFailed && (
            <p role="status" className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-300">
              Couldn&apos;t check the website&apos;s discounts. Check the prices before you complete a sale.
              <button type="button" onClick={retryDiscounts} className="shrink-0 font-bold underline">Try again</button>
            </p>
          )}

          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 gap-2">
            {loading && Array.from({ length: 6 }).map((_, i) => <ProductCardPlaceholder key={i} />)}
            {!loading && displayedProducts.map(p => {
              const avail = getStock(p.id);
              const inCart = cart.filter(c => c.productId === p.id).reduce((sum, c) => sum + c.quantity, 0);
              // An order waiting for restock can take sold-out products: they'll be in before it's sent.
              const exhausted = avail <= 0 && !restockFuture;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addToCart(p)}
                  disabled={exhausted}
                  className={cn("relative flex flex-col items-start gap-1.5 p-2 bg-card border rounded-xl text-left transition-all", exhausted ? "opacity-50 cursor-not-allowed border-border/40" : "border-border/80 hover:border-primary/40 hover:shadow-md hover:shadow-primary/5 active:scale-[0.98]")}
                >
                  {/* Spoken name: "Add to cart: <name> <price> <N left>", the visible text with what it does. */}
                  <span className="sr-only">Add to cart: </span>
                  {inCart > 0 && (
                    <span className="absolute top-2 right-2 min-w-5 h-5 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-extrabold flex items-center justify-center" aria-label={`${inCart} in cart`}>{inCart}</span>
                  )}
                  <div className="w-full aspect-[4/3] rounded-lg bg-primary/10 border border-border/40 flex items-center justify-center overflow-hidden">
                    {p.imageUrl ? (
                      // Product photos can come from any host (e.g. the website's Cloudinary), so a plain img.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.imageUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                    ) : (
                      <Package size={18} className="text-primary/70" />
                    )}
                  </div>
                  <div className="min-w-0 w-full">
                    <p className="text-[12px] font-bold text-foreground line-clamp-2 leading-tight">{p.name}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between w-full mt-auto gap-1">
                    <p className="text-xs font-extrabold text-primary dark:text-red-400"><ShopPrice price={p.sellingPrice} discount={websiteDiscounts.get(p.id)} /></p>
                    <span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap", avail <= p.minStockLevel ? "bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400" : "bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400")}>
                      {avail <= 0 ? (restockFuture ? "Out · order" : "Sold out") : `${avail} left`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {!loading && <ShowMoreButton remaining={remaining} step={step} onClick={showMore} />}
          {!loading && filteredProducts.length === 0 && (
            <div className="bg-card border border-border/80 rounded-2xl">
              {products.length === 0 ? (
                <EmptyState icon={Package} title="No products to sell yet" description="Add active products in the catalog and they will appear here." />
              ) : (
                <EmptyState icon={Search} title="No matching products" description="Try a different search or category." />
              )}
            </div>
          )}
        </div>

        {/* RIGHT: Cart, total & checkout */}
        <div className="lg:sticky lg:top-0 min-w-0 space-y-3">
          <div ref={cartRef} className="bg-card border border-border/80 rounded-2xl shadow-sm overflow-hidden scroll-mt-3">
            {/* Cart Header */}
            <div className="flex items-center justify-between border-b border-border/60 px-4 py-3.5">
              <h2 className="flex items-center gap-2 text-[15px] font-bold">
                <ShoppingCart size={16} />Cart
                {cartUnits > 0 && (
                  <span aria-label={`${cartUnits} ${cartUnits === 1 ? "item" : "items"}`} className="grid h-[22px] min-w-[22px] place-items-center rounded-full bg-foreground px-1.5 text-[11px] font-bold text-background">{cartUnits}</span>
                )}
              </h2>
              {cart.length > 0 && <button type="button" onClick={() => { setCart([]); changeDiscount(null); setDiscountOpen(false); setEditingTotal(false); }} className="text-[12px] font-semibold text-muted-foreground hover:text-red-600 dark:hover:text-red-400">Clear</button>}
            </div>

            {/* Cart Items */}
            <div className="max-h-[28rem] divide-y divide-border/60 overflow-y-auto px-4">
              {cart.length === 0 ? (
                <div className="flex flex-col items-center py-10 text-center text-muted-foreground gap-2">
                  <ShoppingCart size={28} className="opacity-30" />
                  <p className="text-xs font-semibold">Cart is empty</p>
                  <p className="text-[11px]">Tap a product or scan a barcode to add it.</p>
                </div>
              ) : (
                cart.map(item => {
                  const product = products.find(p => p.id === item.productId);
                  const { size, color } = itemOptions({ variant: item.variantLabel });
                  const inStock = lineStock(item);
                  const left = inStock - item.quantity;
                  // Stock is only worth a word at its limit: the last piece, all of them, or more than there is.
                  const stockNote = inStock <= 0 ? "None in stock" : left < 0 ? `Only ${inStock} in stock` : left === 0 ? (inStock === 1 ? "Last one" : `All ${inStock} in stock`) : null;
                  const discounted = item.unitPrice < item.listPrice;
                  return (
                    <div key={lineKey(item)} className="flex gap-3 py-3.5">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-muted">
                        {product?.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={product.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                        ) : (
                          <Package size={16} className="text-muted-foreground" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2.5">
                          <p className="min-w-0 break-words text-sm font-semibold leading-snug text-foreground">{item.name}</p>
                          <p className="shrink-0 text-sm font-bold tabular-nums text-foreground">{rsShort(item.unitPrice * item.quantity)}</p>
                        </div>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-1 text-[12px] text-muted-foreground">
                          {size && <span>{size} ·</span>}
                          {color && <span className="inline-flex items-center gap-1"><Swatch colour={color} />{color} ·</span>}
                          <span>{rsShort(item.listPrice)} each</span>
                        </p>
                        {discounted && (
                          <p className="mt-0.5 text-[12px] font-semibold text-emerald-700 dark:text-emerald-400">
                            {item.discount?.kind === "pct" ? `${parseFloat(item.discount.value)}% off` : `${rsShort(item.listPrice - item.unitPrice)} off each`}
                            {" · "}<span className="font-normal text-muted-foreground line-through">{rsShort(item.listPrice * item.quantity)}</span>
                          </p>
                        )}
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex h-8 shrink-0 items-center rounded-full border border-border">
                            <button type="button" onClick={() => updateQty(item, -1)} disabled={item.quantity <= 1} aria-label={`Decrease ${item.name}`} className="grid h-[30px] w-8 place-items-center rounded-full hover:bg-muted disabled:opacity-30 disabled:hover:bg-transparent"><Minus size={13} /></button>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              value={item.quantity}
                              onChange={e => setQty(item, parseInt(e.target.value, 10))}
                              onFocus={e => e.target.select()}
                              aria-label={`Quantity of ${item.name}`}
                              className="h-full w-8 bg-transparent text-center text-sm font-bold text-foreground focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                            <button type="button" onClick={() => updateQty(item, 1)} aria-label={`Increase ${item.name}`} className="grid h-[30px] w-8 place-items-center rounded-full hover:bg-muted"><Plus size={13} /></button>
                          </div>
                          {stockNote && <span className="whitespace-nowrap text-[11px] font-semibold text-amber-700 dark:text-amber-400">{stockNote}</span>}
                          <div className="-mr-1.5 ml-auto flex shrink-0 items-center">
                          {/* A discount on this item only: Rs off each piece, or a %. */}
                          {!pr && (
                            <button
                              type="button"
                              onClick={e => openDiscount(lineKey(item), e.currentTarget)}
                              aria-label={discounted ? `Change the discount on ${item.name}` : `Discount ${item.name}`}
                              title={discounted ? "Change the discount on this item" : "Discount this item"}
                              className={cn("w-8 h-8 rounded-lg flex items-center justify-center hover:bg-muted", discounted ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground hover:text-foreground")}
                            >
                              <Tag size={15} />
                            </button>
                          )}
                          <button type="button" onClick={() => removeFromCart(item)} aria-label={`Remove ${item.name}`} title="Remove" className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-red-500/10"><X size={15} /></button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Total + checkout */}
            <div className="p-4 border-t border-border/60 space-y-3">
              {/* Billing summary: only the lines that apply, then the total (tap it to type a lower one). */}
              <div className="space-y-1 text-[13px]">
                {pr ? (<>
                <div className="flex justify-between text-muted-foreground"><span>Value of goods given</span><span>{rsShort(total)}</span></div>
                <div className="flex items-center justify-between pt-1 text-foreground"><span className="text-base font-bold">Charged</span><span className="text-[22px] font-extrabold leading-tight tracking-tight">{rsShort(0)}</span></div>
                {instantLabel && <div className="flex justify-between text-muted-foreground"><span>Sent with</span><span>{instantLabel}</span></div>}
                </>) : (<>
                {/* Items shows only when something comes off or is added, so the sums add up. */}
                {(discountAmount > 0 || exchangeCredit > 0 || totalCut > 0 || delivery > 0) && (
                  <div className="flex justify-between text-muted-foreground"><span>Items</span><span>{rsShort(subtotal)}</span></div>
                )}
                {discountAmount > 0 && (
                  <div className="flex justify-between text-muted-foreground"><span>Item discounts</span><span>−{rsShort(discountAmount)}</span></div>
                )}
                {exchangeCredit > 0 && (
                  <div className="flex justify-between gap-3 font-semibold text-teal-700 dark:text-teal-300">
                    <span title={exchangeSale ? `For the items coming back from ${exchangeSale.invoiceNumber}` : undefined}>Exchange credit</span><span>−{rsShort(exchangeCredit)}</span>
                  </div>
                )}
                {/* The order discount, in Rs or %: off the items, never the delivery charge. One line; its pop-up opens on tap. */}
                {totalCut > 0 ? (
                  <div className="flex items-center justify-between gap-2 text-emerald-600">
                    <button
                      type="button"
                      onClick={e => openDiscount("order", e.currentTarget)}
                      title="Change the discount"
                      className="hover:underline underline-offset-2"
                    >
                      Discount{discountLabel(discountOn)}
                    </button>
                    <span className="flex items-center gap-1">
                      −{rsShort(totalCut)}
                      <button
                        type="button"
                        onClick={() => changeDiscount(null)}
                        title="Remove the discount"
                        aria-label="Remove the discount"
                        className="grid h-5 w-5 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  </div>
                ) : null}
                {delivery > 0 && <div className="flex justify-between text-muted-foreground"><span>Delivery</span><span>{rsShort(delivery)}</span></div>}
                <div className="flex items-center justify-between gap-2 pt-1 text-foreground">
                  <span className="flex items-center gap-0.5 text-base font-bold">
                    Total
                    {/* The order discount (Rs or %): just the tag, so a customer reading the screen isn't prompted to ask. */}
                    <button
                      type="button"
                      onClick={e => openDiscount("order", e.currentTarget)}
                      disabled={cart.length === 0}
                      aria-label="Discount"
                      title="Discount"
                      className={cn("grid h-8 w-8 place-items-center rounded-lg hover:bg-muted disabled:opacity-50 disabled:hover:bg-transparent", totalCut > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground hover:text-foreground")}
                    >
                      <Tag size={15} />
                    </button>
                  </span>
                  {editingTotal && cart.length > 0 ? (
                    <span className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground">Rs</span>
                      <input
                        id="pos-final-total"
                        type="number"
                        inputMode="decimal"
                        min={delivery}
                        max={fullTotal}
                        step="0.01"
                        autoFocus
                        value={totalEdit ? totalEdit.value : String(Math.round(grandTotal * 100) / 100)}
                        // A typed total becomes the discount (shown as "Discount (rounded)" above); COD follows it.
                        onChange={e => changeDiscount({ kind: "total", value: e.target.value, base: fullTotal })}
                        onBlur={() => { if (totalEdit && !Number.isFinite(typedTotal)) setOrderDiscount(null); setEditingTotal(false); }}
                        onKeyDown={e => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
                        onFocus={e => e.target.select()}
                        aria-label="Total"
                        title="Type a lower final total; the difference is recorded as a discount"
                        className="h-10 w-36 rounded-lg border border-foreground/40 bg-background pl-8 pr-2.5 text-right text-lg font-extrabold focus:outline-none focus:ring-2 focus:ring-primary/20 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditingTotal(true)}
                      disabled={cart.length === 0}
                      title="Tap to type a lower total; the difference is recorded as a discount"
                      className="border-b border-dashed border-transparent text-[22px] font-extrabold leading-tight tracking-tight tabular-nums hover:enabled:border-muted-foreground disabled:cursor-default"
                    >
                      {rsShort(grandTotal)}
                    </button>
                  )}
                </div>
                {Number.isFinite(typedTotal) && typedTotal > fullTotal && (
                  <p className="text-[11px] font-medium text-amber-600">The total can&apos;t be more than {formatNPR(fullTotal)}. Raise item prices or the delivery charge instead.</p>
                )}
                {Number.isFinite(typedTotal) && typedTotal < delivery && (
                  <p className="text-[11px] font-medium text-amber-600">The total can&apos;t be less than the delivery charge ({formatNPR(delivery)}).</p>
                )}
                {refundDue > 0 && (
                  <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">The old item is worth {formatNPR(refundDue)} more than the new one. Give that back to the customer.</p>
                )}
                {advancePaid > 0 && <div className="flex justify-between text-muted-foreground"><span>Advance paid</span><span>−{rsShort(advancePaid)}</span></div>}
                {!walkIn && <div className="flex justify-between font-bold text-primary dark:text-red-400"><span>COD to Collect</span><span>{rsShort(parseFloat(codAmount) || 0)}</span></div>}
                {change !== null && (
                  <div className="flex justify-between font-bold text-emerald-600">
                    <span>Change to give</span><span>{rsShort(change)}</span>
                  </div>
                )}
                {instantLabel && <div className="flex justify-between text-muted-foreground"><span>Sent with</span><span>{instantLabel}</span></div>}
                </>)}
              </div>

              {future && (
                <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100">
                  <CalendarClock size={13} className="mt-0.5 shrink-0" />
                  <span>
                    {scheduled
                      ? <>Saved as a future order{sendOn ? <> to send on <strong>{sendOnLabel(sendOn)}</strong></> : null}: its stock is set aside now. It will move into Customers &amp; Orders automatically at 00:00 Nepal time on that date; you can move it early from{" "}</>
                      : <>Saved as a future order: what&apos;s in stock is set aside now, the rest waits for restock, and it isn&apos;t counted in sales yet. Send it from{" "}</>}
                    <Link href="/customers?future=1" className="font-semibold underline underline-offset-2">Customers &amp; Orders → Future orders</Link>.
                  </span>
                </p>
              )}

              <Button
                onClick={handleCheckout}
                disabled={cart.length === 0}
                loading={submitting}
                className="h-12 w-full rounded-[14px] text-[15px] font-bold"
              >
                {!submitting && (exchange ? <ArrowLeftRight size={16} /> : future ? <CalendarClock size={16} /> : pr ? <Gift size={16} /> : <Receipt size={16} />)}
                {submitting
                  ? exchange ? "Creating exchange order…" : future ? "Saving future order…" : pr ? "Recording PR order…" : "Completing sale…"
                  : exchange ? `Create exchange order · ${rsShort(amountDue)}`
                  : future ? `${editingFuture ? "Save changes" : "Save future order"} · ${pr ? `${cartUnits} item${cartUnits === 1 ? "" : "s"}` : rsShort(amountDue)}`
                  : pr ? `Record PR order · ${cartUnits} item${cartUnits === 1 ? "" : "s"} free` : `${walkIn ? "Complete sale" : "Complete sale & invoice"} · ${rsShort(amountDue)}`}
              </Button>

              {/* The discount pop-up, for the order or the line whose tag was tapped. */}
              {(discountTarget.id === "order" || discountLine) && (
                <DiscountPopover
                  key={discountTarget.n}
                  open={discountOpen && !pr && cart.length > 0}
                  onClose={() => setDiscountOpen(false)}
                  anchorRef={discountAnchor}
                  align={discountLine ? "end" : "start"}
                  title={discountLine ? `Discount on ${discountLine.name}` : "Discount on the order"}
                  initial={discountLine
                    ? discountLine.discount ?? (discountLine.unitPrice < discountLine.listPrice ? { kind: "rs", value: String(Math.round((discountLine.listPrice - discountLine.unitPrice) * 100) / 100) } : null)
                    : totalCut > 0 && discountOn ? (discountOn.kind === "total" ? { kind: "rs", value: String(totalCut) } : { kind: discountOn.kind, value: discountOn.value }) : null}
                  maxRs={discountLine ? discountLine.listPrice : total}
                  hint={discountLine
                    ? `${formatNPR(discountLine.listPrice)} each${discountLine.quantity > 1 ? ` · ${discountLine.quantity} pieces` : ""}. Rs comes off each piece.`
                    : `Off the items (${formatNPR(total)}), not the delivery.`}
                  preview={d => discountLine
                    ? `${formatNPR(discountLine.listPrice)} → ${formatNPR(discountLine.listPrice - lineDiscountCut(d, discountLine.listPrice))} each`
                    : `Total ${formatNPR(fullTotal)} → ${formatNPR(fullTotal - orderDiscountCut(d, total, delivery))}`}
                  onApply={d => (discountLine ? setLineDiscount(discountLine, d) : changeDiscount(d))}
                  onRemove={discountLine
                    ? (discountLine.unitPrice < discountLine.listPrice ? () => setLineDiscount(discountLine, null) : undefined)
                    : (totalCut > 0 ? () => changeDiscount(null) : undefined)}
                />
              )}
            </div>
          </div>

          {/* Recent Sales Mini-Feed: folded away so the order stays the focus */}
          <details className="group bg-card border border-border/80 rounded-2xl overflow-hidden shadow-sm">
            <summary className="p-4 flex items-center justify-between cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              <h3 className="font-bold text-sm">Recent Transactions</h3>
              <span className="text-[12px] font-semibold text-muted-foreground group-open:hidden">Show</span>
              <span className="text-[12px] font-semibold text-muted-foreground hidden group-open:inline">Hide</span>
            </summary>
            <div className="border-t border-border/60" />
            <div tabIndex={0} aria-label="Recent transactions" className="divide-y divide-border/30 max-h-56 overflow-y-auto">
              {loading && Array.from({ length: 3 }).map((_, i) => <TransactionRowPlaceholder key={i} />)}
              {!loading && sales.length === 0 && (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">No sales recorded yet.</p>
              )}
              {!loading && sales.slice(0, 8).map(s => (
                <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <span className="truncate">{s.invoiceNumber}</span>
                      {s.source === "website" && (
                        <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-full whitespace-nowrap bg-blue-100 dark:bg-blue-950/30 text-blue-700 dark:text-blue-400">
                          Website
                        </span>
                      )}
                      {s.kind === "pr" && (
                        <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded-full whitespace-nowrap bg-primary/10 dark:bg-primary/20 text-primary dark:text-red-400">PR</span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate">{s.customerName ?? "Walk-in"} · {new Date(s.createdAt).toLocaleDateString()}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-extrabold">{formatNPR(s.totalAmount)}</p>
                    <span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded", PAYMENT_STYLES[s.paymentStatus])}>{s.paymentStatus}</span>
                  </div>
                </div>
              ))}
            </div>
          </details>
        </div>
      </div>

      {cart.length > 0 && !cartInView && (
        <button
          type="button"
          onClick={() => cartRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="lg:hidden fixed left-3 right-3 z-20 flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-primary text-primary-foreground text-sm font-bold shadow-lg shadow-primary/30 animate-fade-in"
          style={{ bottom: "calc(max(0.5rem, env(safe-area-inset-bottom)) + 4.75rem)" }}
        >
          <span className="flex items-center gap-2"><ShoppingCart size={15} /> View cart ({cartUnits})</span>
          <span>{formatNPR(grandTotal)}</span>
        </button>
      )}

      {/* Size / colour picker */}
      <Modal
        open={picking !== null}
        onClose={() => setPicking(null)}
        title={picking ? `${picking.name}: pick ${pickAxes(picking)}` : "Pick size"}
        size={picking && new Set(picking.variants.map(v => v.size.trim().toLowerCase())).size > 4 ? "lg" : "md"}
      >
        {picking && (
          <div className="p-4 sm:p-5">
            <VariantPicker
              variants={picking.variants}
              available={id => lineStock({ productId: picking.id, variantId: id }) - (cart.find(c => c.variantId === id)?.quantity ?? 0)}
              onPick={id => {
                const v = picking.variants.find(x => x.id === id);
                if (v) addToCart(picking, v);
              }}
              allowSoldOut={restockFuture}
            />
          </div>
        )}
      </Modal>

      {/* Receipt */}
      <Modal open={showReceipt} onClose={() => setShowReceipt(false)} title="Sale completed" size="sm" hideHeader className="print-area">
        {lastSale && (
          <div className="p-6 space-y-3">
            <div className="text-center space-y-1">
              <div className="no-print w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950/30 flex items-center justify-center mx-auto mb-2">
                <CheckCircle size={24} className="text-emerald-500" />
              </div>
              <h2 className="text-lg font-extrabold">{store.name}</h2>
              {(store.address || store.phone) && (
                <p className="text-[11px] text-muted-foreground">{[store.address, store.phone].filter(Boolean).join(" · ")}</p>
              )}
              <p className="text-xs text-muted-foreground font-mono">{lastSale.invoiceNumber}</p>
            </div>

            <div className="border-t border-dashed border-border/60 pt-4 space-y-2 text-xs">
              <div className="flex justify-between gap-3"><span className="text-muted-foreground">Customer</span><span className="font-semibold text-right">{lastSale.customerName ?? "Walk-in Customer"}</span></div>
              {lastSale.customer && <div className="flex justify-between gap-3"><span className="text-muted-foreground">Customer ID</span><span className="font-semibold font-mono text-right">{lastSale.customer.code}</span></div>}
              <div className="flex justify-between gap-3"><span className="text-muted-foreground">Date</span><span className="font-semibold text-right">{new Date(lastSale.createdAt).toLocaleString()}</span></div>
              <div className="flex justify-between gap-3"><span className="text-muted-foreground">Payment</span><span className="font-semibold text-right">{lastSale.kind === "pr"
                ? "PR · given free"
                : receiptExtras.walkIn
                ? (paymentPartsLabel(lastSale.payments) ? `${paymentPartsLabel(lastSale.payments)} (paid)` : lastSale.paymentMethod === "QR" ? "QR (paid)" : "Cash (paid)")
                : receiptExtras.deliveryPay === "paid" ? "Fully paid" : receiptExtras.deliveryPay === "partial" ? "Partially paid" : "Cash on Delivery"}</span></div>
              {courierBooking && (
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Upaya</span>
                  <span className={cn("font-semibold text-right break-words min-w-0", courierBooking.state === "booked" && "text-emerald-600", courierBooking.state === "failed" && "text-red-600")}>
                    {courierBooking.text}
                  </span>
                </div>
              )}
            </div>

            <div className="border-t border-dashed border-border/60 pt-4 space-y-1.5">
              {lastSale.items.map(item => (
                <div key={item.id} className="text-xs">
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0 break-words font-semibold">{item.product.name}</span>
                    <span className="font-semibold shrink-0">{formatNPR(item.unitPrice * item.quantity)}</span>
                  </div>
                  <p className="text-[12px] text-muted-foreground">
                    {[itemOptionsText(item), `${item.quantity} × ${formatNPR(item.unitPrice)}`].filter(Boolean).join(" · ")}
                  </p>
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-border/60 pt-4 space-y-1.5 text-xs">
              {lastSale.discount > 0 && <div className="flex justify-between text-emerald-600"><span>Discount</span><span>−{formatNPR(lastSale.discount)}</span></div>}
              {lastSale.deliveryAmount > 0 && <div className="flex justify-between text-muted-foreground"><span>Delivery</span><span>{formatNPR(lastSale.deliveryAmount)}</span></div>}
              <div className="flex justify-between font-extrabold text-base text-foreground pt-1 border-t border-border/60"><span>TOTAL</span><span>{formatNPR(lastSale.totalAmount + lastSale.deliveryAmount)}</span></div>
              {receiptExtras.advance > 0 && <div className="flex justify-between text-muted-foreground"><span>Advance paid</span><span>−{formatNPR(receiptExtras.advance)}</span></div>}
              {!receiptExtras.walkIn && lastSale.paymentMethod === "COD" && <div className="flex justify-between font-bold text-primary dark:text-red-400"><span>COD to Collect</span><span>{formatNPR(lastSale.codAmount)}</span></div>}
              {receiptExtras.cashReceived !== null && (
                <>
                  <div className="flex justify-between text-muted-foreground"><span>{lastSale.paymentMethod === "QR" ? "QR received" : "Cash received"}</span><span>{formatNPR(receiptExtras.cashReceived)}</span></div>
                  {receiptExtras.cashReceived > lastSale.totalAmount + lastSale.deliveryAmount && (
                    <div className="flex justify-between font-bold"><span>Change</span><span>{formatNPR(receiptExtras.cashReceived - (lastSale.totalAmount + lastSale.deliveryAmount))}</span></div>
                  )}
                </>
              )}
            </div>

            <div className="text-center text-[10px] text-muted-foreground mt-2">
              Thank you for shopping at {store.name}!
            </div>

            <div className="no-print space-y-2">
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setPrintReceipt(true)} className="flex-1 px-2 whitespace-nowrap">
                  <Printer size={14} /> Print Receipt
                </Button>
                <Button variant="secondary" onClick={() => setShowLabel(true)} className="flex-1 px-2 whitespace-nowrap">
                  <Tag size={14} /> Customer Label
                </Button>
              </div>
              <Button onClick={() => setShowReceipt(false)} className="w-full font-bold" data-autofocus>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {lastSale && (
        <CustomerLabelDialog open={showLabel} onClose={() => setShowLabel(false)} order={lastSale} store={store} />
      )}
      {lastSale && printReceipt && (
        <ReceiptDialog open onClose={() => setPrintReceipt(false)} sales={[lastSale]} store={store} />
      )}
      </div>
</>
  );
}
