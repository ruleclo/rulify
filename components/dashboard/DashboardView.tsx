"use client";

// The dashboard in calm black and white: the v2 sample (drafts/rulify-dashboard-v2.html)
// built for real. Five cards for today, one Sales box (period, chart, items sold),
// then what needs doing and what is running low. Every number opens the orders behind it.
//
// Props only: the page loads the data and does the saving, so this can also be
// shown with made-up numbers. Money is shown without paisa here, to read easily.

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Banknote, CalendarDays, Globe, Store, Wallet } from "lucide-react";
import { Modal } from "@/components/shared/Modal";
import { Pulse } from "@/components/shared/Pulse";
import { cn } from "@/lib/utils";
import { channelOf, isShopSale } from "@/lib/analytics";
import { countsAsOrder, countsAsSale, customerKey } from "@/lib/orders";
import { courierCodAmount } from "@/lib/courier";
import { cashIntoCounter, counterBalance } from "@/lib/cash";
import type { LowStockLine } from "@/lib/lowStock";
import type { CashEntry, Sale } from "@/lib/types";

/* ── Numbers and dates ── */

const money = new Intl.NumberFormat("en-NP", { maximumFractionDigits: 0 });
const rs = (n: number) => `Rs. ${money.format(Math.round(n))}`;
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "")}k` : String(Math.round(n)));
const plural = (n: number, one: string, many: string) => `${money.format(n)} ${n === 1 ? one : many}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayStartOf = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const addDays = (day: number, n: number) => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); };
const atHour = (day: number, h: number) => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime(); };
const monthStartOf = (day: number) => { const d = new Date(day); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
const dayLabel = (t: number) => { const d = new Date(t); return `${MON[d.getMonth()]} ${d.getDate()}`; };
const longDay = (t: number) => `${WEEK[new Date(t).getDay()]}, ${dayLabel(t)}`;
const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
const monthName = (t: number) => new Date(t).toLocaleDateString("en-GB", { month: "long" });
const timeOf = (s: Sale) => new Date(s.createdAt).getTime();
const sum = <T,>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0);

/* ── Shared looks (from the sample's CSS) ── */

const card = "rounded-2xl border border-border/80 bg-card shadow-sm";
const clickable = "cursor-pointer transition-colors hover:border-[var(--d-axis)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";
const btn = "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-primary bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90";
const ghost = "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-border bg-secondary px-3.5 py-2 text-xs font-semibold text-secondary-foreground transition-colors hover:bg-muted";
const small = "px-2.5 py-1 text-[11px] rounded-lg";
const linkBtn = "cursor-pointer text-[11px] font-semibold text-primary hover:underline";
const sub = "text-[11px] text-muted-foreground";
const h2 = "text-base font-bold text-foreground";
const rowLine = "border-b border-[var(--d-grid)] last:border-b-0";

function Swatch({ shop, className }: { shop: boolean; className?: string }) {
  return <i aria-hidden className={cn("inline-block h-2 w-2 shrink-0 rounded-[2px]", className)} style={{ background: shop ? "var(--d-shop)" : "var(--d-online)" }} />;
}

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex gap-0.5 rounded-[10px] border border-border bg-muted p-0.5">
      {options.map(o => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={cn(
            "cursor-pointer whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
            value === o.key ? "bg-card text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_1px_hsl(var(--border))]" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── Sums ── */

type Sums = { shop: number; online: number; shopN: number; onlineN: number };
type Row = { s: Sale; t: number; shop: boolean };

function sums(list: Row[]): Sums {
  const out = { shop: 0, online: 0, shopN: 0, onlineN: 0 };
  for (const r of list) {
    // An exchange's money counts, but it isn't one more order.
    const order = countsAsOrder(r.s) ? 1 : 0;
    if (r.shop) { out.shop += r.s.totalAmount; out.shopN += order; } else { out.online += r.s.totalAmount; out.onlineN += order; }
  }
  return out;
}

export type Period = "day" | "week" | "month";
type Bucket = Sums & { from: number; to: number; label: string; title: string; later: boolean };

/* ── Order lists (shown in a pop-up) ── */

const CHANNEL: Record<string, string> = { website: "Website", upaya: "Upaya", store: "Walk-in", delivery: "Delivery" };
const PAY: Record<string, string> = { CASH: "Cash", QR: "Online", COD: "COD" };
function channelName(s: Sale) {
  const c = channelOf(s);
  if (c === "instant") return s.deliveryVia ? s.deliveryVia.charAt(0).toUpperCase() + s.deliveryVia.slice(1) : "Yango / Pathao";
  return CHANNEL[c] ?? "";
}

function OrderRow({ sale, now, amount, extra }: { sale: Sale; now: number; amount?: number; extra?: string }) {
  const t = timeOf(sale);
  const when = dayStartOf(t) === dayStartOf(now) ? clock(t) : `${dayLabel(t)}, ${clock(t)}`;
  const exchange = !countsAsOrder(sale) && countsAsSale(sale);
  return (
    <Link href={`/customers/${encodeURIComponent(customerKey(sale))}`} className={cn("-mx-2 block rounded-lg px-2 py-[11px] transition-colors hover:bg-[var(--d-hover)]", rowLine)}>
      <span className="flex items-baseline justify-between gap-2.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
          <Swatch shop={isShopSale(sale)} />
          <span className="truncate">{sale.customerName || "Walk-in"}</span>
          {exchange && <span className="rounded-md border border-border bg-muted px-[7px] py-px text-[11.5px] font-medium text-muted-foreground">Exchange</span>}
        </span>
        <span className="whitespace-nowrap text-xs font-bold text-foreground">{rs(amount ?? sale.totalAmount)}</span>
      </span>
      <span className="mt-0.5 block text-[11px] text-muted-foreground">
        {[when, sale.invoiceNumber, channelName(sale), PAY[sale.paymentMethod] ?? ""].filter(Boolean).join(" · ")}{extra ? ` · ${extra}` : ""}
      </span>
      <span className="mt-0.5 block text-[11px] text-foreground/80">
        {sale.items.map((item, i) => (
          <React.Fragment key={i}>
            {i > 0 && ", "}
            {item.product.name}
            {item.variant && <span className="text-muted-foreground"> ({item.variant})</span>}
            {item.quantity > 1 && ` ×${item.quantity}`}
          </React.Fragment>
        ))}
      </span>
    </Link>
  );
}

function SectionHead({ left, right }: { left: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-1 mt-4 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground first:mt-0.5">
      <span className="inline-flex items-center gap-1.5">{left}</span>
      {right !== undefined && <span className="normal-case tracking-normal text-muted-foreground">{right}</span>}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-8 text-center text-xs text-muted-foreground">{children}</p>;

function OrderList({ list, now, split, amount }: { list: Sale[]; now: number; split?: boolean; amount?: (s: Sale) => number }) {
  if (!list.length) return <Empty>No orders here.</Empty>;
  if (!split) return <>{list.map(s => <OrderRow key={s.id} sale={s} now={now} amount={amount?.(s)} />)}</>;
  const parts = [
    { name: "Shop", shop: true, l: list.filter(s => isShopSale(s)) },
    { name: "Online", shop: false, l: list.filter(s => !isShopSale(s)) },
  ].filter(p => p.l.length);
  return (
    <>
      {parts.map(p => (
        <div key={p.name}>
          <SectionHead left={<><Swatch shop={p.shop} /> {p.name} · {plural(p.l.filter(s => countsAsOrder(s)).length, "order", "orders")}</>} right={rs(sum(p.l, s => s.totalAmount))} />
          {p.l.map(s => <OrderRow key={s.id} sale={s} now={now} amount={amount?.(s)} />)}
        </div>
      ))}
    </>
  );
}

/* ── The chart: stacked bars, shop under online ── */

function niceStep(max: number) {
  const raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}
const topRounded = (x: number, y: number, w: number, h: number, r: number) => {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

function SalesChart({ buckets, period, onOpen }: { buckets: Bucket[]; period: Period; onOpen: (b: Bucket) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = Math.max(width, 280), H = 230, L = 44, R = 6, T = 22, B = 26, pw = W - L - R, ph = H - T - B, base = T + ph;
  const top = Math.max(...buckets.map(b => b.shop + b.online), 1000), step = niceStep(top), ymax = step * Math.ceil(top / step);
  const y = (v: number) => base - (v / ymax) * ph;
  const slot = pw / buckets.length, bw = Math.min(30, slot * 0.62), every = Math.max(1, Math.ceil((period === "day" ? 36 : 46) / slot));
  let maxI = 0;
  buckets.forEach((b, i) => { if (b.shop + b.online > buckets[maxI].shop + buckets[maxI].online) maxI = i; });
  const ticks: number[] = [];
  for (let v = 0; v <= ymax + 1; v += step) ticks.push(v);
  const hb = hover === null ? null : buckets[hover];

  return (
    <div ref={box} className="relative" style={{ minHeight: H }}>
      {width > 0 && (
        <svg viewBox={`0 0 ${W} ${H}`} height={H} className="block w-full overflow-visible" role="img" aria-label="Shop and online sales, stacked bars. Click a bar to see its orders.">
          {hover !== null && <rect x={L + hover * slot + 1} y={T - 6} width={slot - 2} height={ph + 6} rx={6} fill="var(--d-barhl)" />}
          {ticks.map(v => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v ? "var(--d-grid)" : "var(--d-axis)"} strokeWidth={1} />
              <text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--d-faint)">{v ? short(v) : "0"}</text>
            </g>
          ))}
          {buckets.map((b, i) => {
            const x = L + i * slot + (slot - bw) / 2, hs = (b.shop / ymax) * ph, ho = (b.online / ymax) * ph;
            const shopH = b.shop > 0 ? Math.max(hs, 2) : 0, gap = b.shop > 0 ? 2 : 0, onlineH = Math.max(ho - gap, 2);
            const has = b.shop + b.online > 0;
            return (
              <g key={b.from}>
                {b.shop > 0 && <path d={b.online > 0 ? `M${x},${base}V${base - shopH}H${x + bw}V${base}Z` : topRounded(x, base - shopH, bw, shopH, 4)} fill="var(--d-shop)" />}
                {b.online > 0 && <path d={topRounded(x, base - shopH - gap - onlineH, bw, onlineH, 4)} fill="var(--d-online)" />}
                {(i % every === 0 || i === buckets.length - 1) && (
                  <text x={x + bw / 2} y={base + 17} textAnchor="middle" fontSize={11} fill="var(--d-faint)" opacity={b.later ? 0.45 : 1}>{b.label}</text>
                )}
                {i === maxI && has && (
                  <text x={x + bw / 2} y={y(b.shop + b.online) - 7} textAnchor="middle" fontSize={11} fontWeight={600} fill="hsl(var(--foreground))">Rs. {short(b.shop + b.online)}</text>
                )}
                <rect
                  x={L + i * slot} y={T - 6} width={slot} height={ph + B + 6} fill="transparent"
                  className={has ? "cursor-pointer outline-none" : "outline-none"}
                  tabIndex={has ? 0 : -1}
                  role={has ? "button" : undefined}
                  aria-label={has ? `${b.title}: ${rs(b.shop + b.online)}. Open its orders.` : undefined}
                  onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  onClick={() => { if (has) { setHover(null); onOpen(b); } }}
                  onKeyDown={e => { if (has && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOpen(b); } }}
                />
              </g>
            );
          })}
        </svg>
      )}
      {hb && hover !== null && (
        <div
          className="pointer-events-none absolute z-[2] min-w-[190px] rounded-[10px] border border-border bg-popover px-[11px] py-[9px] text-xs shadow-[0_12px_40px_rgba(0,0,0,0.14),0_2px_6px_rgba(0,0,0,0.06)]"
          style={{ left: Math.min(Math.max(L + (hover + 0.5) * slot - 100, 0), W - 200), top: -14 }}
        >
          <div className="mb-[5px] font-semibold">{hb.title}</div>
          {hb.later ? (
            <div className="mt-[5px] text-[11.5px] text-[var(--d-faint)]">Later today</div>
          ) : hb.shop + hb.online > 0 ? (
            <>
              <div className="flex items-center justify-between gap-1.5 tabular-nums"><span className="flex items-center gap-[7px] text-muted-foreground"><Swatch shop />Shop · {plural(hb.shopN, "order", "orders")}</span><span>{rs(hb.shop)}</span></div>
              <div className="flex items-center justify-between gap-1.5 tabular-nums"><span className="flex items-center gap-[7px] text-muted-foreground"><Swatch shop={false} />Online · {plural(hb.onlineN, "order", "orders")}</span><span>{rs(hb.online)}</span></div>
              <div className="mt-[5px] flex justify-between border-t border-border pt-[5px] font-semibold tabular-nums"><span>Total</span><span>{rs(hb.shop + hb.online)}</span></div>
              <div className="mt-[5px] text-[11.5px] text-[var(--d-faint)]">Click to see the orders</div>
            </>
          ) : (
            <div className="mt-[5px] text-[11.5px] text-[var(--d-faint)]">No sales</div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── The pop-up's contents ── */

type ItemRow = { productId: string; name: string; pcs: number; shop: number; online: number; value: number };
type Sheet =
  | { kind: "orders"; title: string; list: Sale[]; split?: boolean; link?: { href: string; label: string }; amount?: (s: Sale) => number }
  | { kind: "cod" }
  | { kind: "item"; row: ItemRow; range: [number, number]; periodName: string }
  | { kind: "out" }
  | { kind: "low" }
  | { kind: "cash" };

export type DashboardViewProps = {
  sales: Sale[];
  /** Cash counter entries, newest first. */
  cash: CashEntry[];
  low: LowStockLine[];
  ignoredLow: LowStockLine[];
  outOfStock: string[];
  loading: boolean;
  now: number;
  onCount: () => void;
  onCashOut: () => void;
  onRemoveCash: (entry: CashEntry) => void;
  onIgnoreLow: (line: LowStockLine) => void;
  onRestoreLow: (line: LowStockLine) => void;
  /** Shown above the header (the phone "install the app" card). */
  top?: React.ReactNode;
};

export function DashboardView(props: DashboardViewProps) {
  const { sales, cash, low, ignoredLow, outOfStock, loading, now } = props;
  const [period, setPeriod] = useState<Period>("day");
  const [asTable, setAsTable] = useState(false);
  const [allItems, setAllItems] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [flash, setFlash] = useState(false);
  const salesBox = useRef<HTMLElement>(null);

  const today = dayStartOf(now), tomorrow = addDays(today, 1);
  const rows = useMemo<Row[]>(
    () => sales.filter(countsAsSale).map(s => ({ s, t: timeOf(s), shop: isShopSale(s) })),
    [sales],
  );
  const between = (from: number, to: number) => rows.filter(r => r.t >= from && r.t < to);
  const range: [number, number] = period === "day" ? [today, tomorrow] : period === "week" ? [addDays(today, -6), tomorrow] : [monthStartOf(today), tomorrow];
  const periodName = period === "day" ? "Today" : period === "week" ? "Last 7 days" : `${monthName(today)} (${dayLabel(range[0])} – ${dayLabel(today)})`;

  /* Today, and the month so far */
  const todayRows = between(today, tomorrow);
  const day = sums(todayRows);
  const monthFrom = monthStartOf(today);
  const month = sums(between(monthFrom, tomorrow));

  /* Cash in the counter */
  const balance = useMemo(() => counterBalance(cash, sales), [cash, sales]);
  const cashToday = todayRows.filter(r => cashIntoCounter(r.s) > 0);
  const cashSince = balance ? rows.filter(r => r.t > balance.countedAt.getTime() && cashIntoCounter(r.s) > 0).map(r => r.s) : [];

  /* COD still to come in, and what needs doing */
  const work = useMemo(() => {
    const cod: Sale[] = [], ready: Sale[] = [], hub: Sale[] = [], returns: Sale[] = [], unpaid: Sale[] = [];
    for (const s of sales) {
      const withCourier = Boolean(s.courierTrackingCode) && s.courierStatus !== "cancelled";
      if (s.deliveryStatus === "IN_PROCESS") {
        if (courierCodAmount(s) > 0) cod.push(s);
        if (withCourier) {
          // On its way with Upaya: nothing to do.
        } else if (s.deliveryVia) {
          // Sent with Yango or Pathao: nothing to do with Upaya.
        } else if (s.courierAreaId) ready.push(s);
        else if (s.customerAddress) hub.push(s);
      }
      if (s.deliveryStatus === "RETURN_PROCESS") returns.push(s);
      if (s.deliveryStatus === "DELIVERED" && s.paymentStatus !== "PAID") unpaid.push(s);
    }
    const sent = (s: Sale) => (Boolean(s.courierTrackingCode) && s.courierStatus !== "cancelled") || Boolean(s.deliveryVia);
    return { cod, codSent: cod.filter(sent), codWaiting: cod.filter(s => !sent(s)), ready, hub, returns, unpaid };
  }, [sales]);
  const codTotal = sum(work.cod, s => courierCodAmount(s));
  const unpaidAmount = sum(work.unpaid, s => courierCodAmount({ ...s, paymentStatus: "UNPAID" }));

  /* The chosen period: chart buckets and items sold */
  const inRange = between(range[0], range[1]);
  const periodSums = sums(inRange);
  const buckets: Bucket[] = (() => {
    const list: Omit<Bucket, keyof Sums>[] = [];
    if (period === "day") {
      const hours = rows.filter(r => r.t >= today && r.t < tomorrow).map(r => new Date(r.t).getHours());
      const lo = Math.min(10, ...hours), hi = Math.max(20, ...hours);
      for (let h = lo; h <= hi; h++) {
        list.push({ from: atHour(today, h), to: atHour(today, h + 1), label: hourLabel(h).replace(" ", "").toLowerCase(), title: `${hourLabel(h)} – ${hourLabel((h + 1) % 24)}`, later: atHour(today, h) > now });
      }
    } else {
      for (let t = range[0]; t < range[1]; t = addDays(t, 1)) list.push({ from: t, to: addDays(t, 1), label: dayLabel(t), title: longDay(t), later: false });
    }
    return list.map(b => ({ ...b, ...sums(rows.filter(r => r.t >= b.from && r.t < b.to)) }));
  })();
  const items = (() => {
    const byProduct = new Map<string, ItemRow>();
    for (const r of inRange) {
      for (const item of r.s.items) {
        const row = byProduct.get(item.productId) ?? { productId: item.productId, name: item.product.name, pcs: 0, shop: 0, online: 0, value: 0 };
        row.pcs += item.quantity;
        if (r.shop) row.shop += item.quantity; else row.online += item.quantity;
        row.value += item.quantity * item.unitPrice;
        byProduct.set(item.productId, row);
      }
    }
    return [...byProduct.values()].sort((a, b) => b.pcs - a.pcs || b.value - a.value || a.name.localeCompare(b.name));
  })();
  const pieces = sum(items, r => r.pcs);
  const shownItems = allItems ? items : items.slice(0, 7);

  function choosePeriod(p: Period) {
    setPeriod(p);
    setAllItems(false);
  }
  function openMonth() {
    choosePeriod("month");
    salesBox.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setFlash(true);
    setTimeout(() => setFlash(false), 1200);
  }
  const ordersSheet = (title: string, list: Row[] | Sale[], opts: Omit<Extract<Sheet, { kind: "orders" }>, "kind" | "title" | "list"> = {}) =>
    setSheet({ kind: "orders", title, list: list.map(x => ("s" in x ? x.s : x)), ...opts });

  const value = (v: React.ReactNode) => (loading ? <Pulse className="my-1 h-7 w-32" /> : v);

  /* What needs doing: only what has something waiting */
  const todos = [
    { n: work.ready.length, what: "Ready to send with the courier", note: "Paid or COD orders with an area, not booked yet", open: () => ordersSheet("Ready to send with the courier", work.ready, { link: { href: "/upaya", label: "Open the Upaya page" } }) },
    { n: work.hub.length, what: "Need an area before sending", note: "Delivery orders without a courier area", open: () => ordersSheet("Need an area before sending", work.hub, { link: { href: "/customers?status=IN_PROCESS&source=waiting", label: "Open in Orders" } }) },
    { n: work.returns.length, what: "Coming back as returns", note: "Check them in when they arrive", open: () => ordersSheet("Coming back as returns", work.returns, { link: { href: "/customers?status=RETURN_PROCESS", label: "Open in Orders" } }) },
    { n: work.unpaid.length, what: "Delivered but not paid yet", note: unpaidAmount > 0 ? `${rs(unpaidAmount)} to match with the courier's payout` : "", open: () => ordersSheet("Delivered but not paid yet", work.unpaid, { link: { href: "/customers?status=DELIVERED", label: "Open in Orders" } }) },
    { n: outOfStock.length, what: outOfStock.length === 1 ? "Product out of stock" : "Products out of stock", note: outOfStock.slice(0, 3).join(", "), open: () => setSheet({ kind: "out" }) },
    { n: low.length, what: "Sizes low on stock", note: "Below the number you keep on hand", open: () => setSheet({ kind: "low" }) },
  ].filter(t => t.n > 0);

  return (
    <div className="w-full pb-6">
      {props.top}

      <header className="mb-4 flex items-end justify-between gap-3 sm:mb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" suppressHydrationWarning>{new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-foreground md:text-2xl">Dashboard</h1>
        </div>
      </header>

      {/* Today */}
      <section aria-label="Today" className="mb-4 grid grid-cols-1 items-stretch gap-3 sm:mb-5 sm:grid-cols-2 sm:gap-4 min-[73.75rem]:grid-cols-5">
        <StatButton label="Shop sales today" icon={Store} onClick={() => ordersSheet("Shop sales · today", todayRows.filter(r => r.shop), { link: { href: "/customers?filter=today", label: "Open in Orders" } })} more="See these orders ›">
          {value(<span className={statValue}>{rs(day.shop)}</span>)}
          <span className={statNote}>{plural(day.shopN, "order", "orders")} · walk-in, Yango, Pathao</span>
        </StatButton>
        <StatButton label="Online sales today" icon={Globe} onClick={() => ordersSheet("Online sales · today", todayRows.filter(r => !r.shop), { link: { href: "/customers?filter=today", label: "Open in Orders" } })} more="See these orders ›">
          {value(<span className={statValue}>{rs(day.online)}</span>)}
          <span className={statNote}>{plural(day.onlineN, "order", "orders")} · website, delivery, Upaya</span>
        </StatButton>
        <StatButton label="This month" icon={CalendarDays} onClick={openMonth} more="See it by day ›">
          {value(<span className={statValue}>{rs(month.shop + month.online)}</span>)}
          <span className={statNote}>{plural(month.shopN + month.onlineN, "order", "orders")} · {dayLabel(monthFrom)} – {dayLabel(today)}</span>
          <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><Swatch shop />Shop <b className="font-semibold text-foreground">{rs(month.shop)}</b></span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><Swatch shop={false} />Online <b className="font-semibold text-foreground">{rs(month.online)}</b></span>
          </span>
        </StatButton>

        {/* Cash in counter: not a link; its buttons count, take out and show the history */}
        <div className={cn(card, statBox)}>
          <StatHead label="Cash in counter" icon={Banknote} />
          {loading ? <Pulse className="my-1 h-7 w-32" /> : !balance ? (
            <>
              <span className="mt-1 text-lg font-black tracking-tight text-muted-foreground sm:text-xl">Not counted yet</span>
              <span className={statNote}>
                Walk-in cash today:{" "}
                <button type="button" className={linkBtn} onClick={() => ordersSheet("Walk-in cash sales · today", cashToday, { amount: s => cashIntoCounter(s) })}>
                  {rs(sum(cashToday, r => cashIntoCounter(r.s)))} · {plural(cashToday.length, "sale", "sales")}
                </button>
              </span>
              <div className="mt-auto flex flex-wrap gap-2 pt-2.5"><button type="button" className={btn} onClick={props.onCount}>Count the cash</button></div>
            </>
          ) : (
            <>
              <span className={cn(statValue, balance.balance < 0 && "text-[var(--d-bad)]")}>{rs(balance.balance)}</span>
              {balance.balance < 0 && <span className="text-[11px] font-medium text-[var(--d-bad)]">Less than nothing: count it again.</span>}
              <div className="mt-1.5 grid gap-0.5 rounded-xl bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <div className="flex justify-between gap-2">
                  <span>Counted {dayStartOf(balance.countedAt.getTime()) === today ? "at " + clock(balance.countedAt.getTime()) : `${dayLabel(balance.countedAt.getTime())}, ${clock(balance.countedAt.getTime())}`}</span>
                  <span className="shrink-0 whitespace-nowrap">{rs(balance.counted)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <button type="button" className="cursor-pointer text-left underline decoration-dotted underline-offset-[3px]" onClick={() => ordersSheet("Cash sales since the last count", cashSince, { amount: s => cashIntoCounter(s) })}>
                    + cash sales since ({balance.cashSaleCount})
                  </button>
                  <span className="shrink-0 whitespace-nowrap">{rs(balance.cashSales)}</span>
                </div>
                <div className="flex justify-between gap-2"><span>− taken out</span><span className="shrink-0 whitespace-nowrap">{rs(balance.takenOut)}</span></div>
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-2.5">
                <button type="button" className={btn} onClick={props.onCashOut}>Cash out</button>
                <button type="button" className={ghost} onClick={props.onCount}>Count</button>
                <button type="button" className={linkBtn} onClick={() => setSheet({ kind: "cash" })}>History</button>
              </div>
            </>
          )}
        </div>

        <StatButton label="COD to collect" icon={Wallet} onClick={() => setSheet({ kind: "cod" })} more="See who owes it ›">
          {value(<span className={statValue}>{rs(codTotal)}</span>)}
          <span className={statNote}>{plural(work.cod.length, "order", "orders")} · {work.codWaiting.length} not sent yet, {work.codSent.length} with the courier</span>
        </StatButton>
      </section>

      {/* Sales over the chosen period */}
      <section
        ref={salesBox}
        aria-labelledby="sales-title"
        className={cn(card, "mb-4 scroll-mt-4 p-5 transition-shadow duration-1000 sm:mb-5 sm:p-6", flash && "shadow-[0_0_0_3px_color-mix(in_srgb,hsl(var(--foreground))_35%,transparent)] duration-0")}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 id="sales-title" className={h2}>Sales</h2>
            <p className={sub}>Shop = walk-in, Yango, Pathao · Online = website, delivery, Upaya</p>
          </div>
          <Seg label="Period" value={period} onChange={choosePeriod} options={[{ key: "day", label: "Today" }, { key: "week", label: "7 days" }, { key: "month", label: "This month" }]} />
        </div>
        <div className="grid grid-cols-1 gap-6 min-[62.5rem]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {([
                { key: "shop", k: "Shop", v: periodSums.shop, n: periodSums.shopN },
                { key: "online", k: "Online", v: periodSums.online, n: periodSums.onlineN },
                { key: "all", k: "Total", v: periodSums.shop + periodSums.online, n: periodSums.shopN + periodSums.onlineN },
              ] as const).map(t => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => ordersSheet(
                    `${t.key === "all" ? "All sales" : t.key === "shop" ? "Shop sales" : "Online sales"} · ${periodName}`,
                    t.key === "all" ? inRange : inRange.filter(r => r.shop === (t.key === "shop")),
                    { split: t.key === "all" },
                  )}
                  className={cn("cursor-pointer rounded-xl border border-border px-3 py-2.5 text-left transition-colors hover:border-[var(--d-axis)] hover:bg-[var(--d-hover)]", t.key === "all" && "col-span-2 sm:col-span-1")}
                >
                  <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{t.key !== "all" && <Swatch shop={t.key === "shop"} />}{t.k}</span>
                  <span className="block text-sm font-black text-foreground sm:text-base">{loading ? <Pulse className="h-6 w-20" /> : rs(t.v)}</span>
                  <span className="block text-[10px] text-muted-foreground">{plural(t.n, "order", "orders")}</span>
                </button>
              ))}
            </div>
            <div className="mb-1 mt-2 flex items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">
                {period === "day" ? "By hour · click a bar to see its orders" : period === "week" ? "By day · click a bar to see its orders" : `${monthName(today)} so far, by day · click a bar`}
              </p>
              <button type="button" className={cn(linkBtn, "shrink-0 whitespace-nowrap")} onClick={() => setAsTable(v => !v)}>{asTable ? "Show as chart" : "Show as table"}</button>
            </div>
            {loading ? (
              <Pulse className="h-[230px] w-full rounded-xl" />
            ) : asTable ? (
              <div>
                <table className="w-full border-collapse text-xs tabular-nums">
                  <thead>
                    <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <th className="border-b border-border px-1.5 py-[7px] text-left font-medium">{period === "day" ? "Hour" : "Day"}</th>
                      <th className="border-b border-border px-1.5 py-[7px] text-right font-medium">Shop</th>
                      <th className="border-b border-border px-1.5 py-[7px] text-right font-medium">Online</th>
                      <th className="border-b border-border px-1.5 py-[7px] text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buckets.filter(b => !b.later).map(b => (
                      <tr key={b.from} tabIndex={0} onClick={() => ordersSheet(period === "day" ? `Today, ${b.title}` : b.title, between(b.from, b.to), { split: true })} onKeyDown={e => { if (e.key === "Enter") ordersSheet(period === "day" ? `Today, ${b.title}` : b.title, between(b.from, b.to), { split: true }); }} className="cursor-pointer hover:bg-[var(--d-hover)]">
                        <td className="border-b border-[var(--d-grid)] px-1.5 py-[7px]">{b.title}</td>
                        <td className="border-b border-[var(--d-grid)] px-1.5 py-[7px] text-right">{rs(b.shop)}</td>
                        <td className="border-b border-[var(--d-grid)] px-1.5 py-[7px] text-right">{rs(b.online)}</td>
                        <td className="border-b border-[var(--d-grid)] px-1.5 py-[7px] text-right font-semibold">{rs(b.shop + b.online)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1.5 text-[11px] text-muted-foreground">Click a row to see its orders.</p>
              </div>
            ) : (
              <SalesChart buckets={buckets} period={period} onOpen={b => ordersSheet(period === "day" ? `Today, ${b.title}` : b.title, between(b.from, b.to), { split: true })} />
            )}
          </div>

          <div className="min-w-0 min-[62.5rem]:border-l min-[62.5rem]:border-border min-[62.5rem]:pl-6">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <h3 className="text-base font-bold text-foreground">Items sold</h3>
              <span className="text-[11px] text-muted-foreground">{plural(pieces, "piece", "pieces")} · {plural(items.length, "item", "items")}</span>
            </div>
            {loading ? (
              <div className="space-y-2">{Array.from({ length: 5 }, (_, i) => <Pulse key={i} className="h-10 w-full" />)}</div>
            ) : items.length === 0 ? (
              <Empty>Nothing sold in this period yet.</Empty>
            ) : (
              shownItems.map(r => (
                <button
                  key={r.productId}
                  type="button"
                  onClick={() => setSheet({ kind: "item", row: r, range, periodName })}
                  className={cn("grid w-full cursor-pointer grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-1 py-2 text-left transition-colors hover:bg-[var(--d-hover)]", rowLine)}
                >
                  <span className="h-7 rounded-lg bg-muted text-center text-sm font-black leading-7 text-foreground">{r.pcs}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-foreground" title={r.name}>{r.name}</span>
                    <span className="flex gap-2.5 text-[11px] text-muted-foreground">
                      {r.shop > 0 && <span className="inline-flex items-center gap-[5px]"><Swatch shop className="h-[7px] w-[7px]" />{r.shop} shop</span>}
                      {r.online > 0 && <span className="inline-flex items-center gap-[5px]"><Swatch shop={false} className="h-[7px] w-[7px]" />{r.online} online</span>}
                    </span>
                  </span>
                  <span className="text-right text-[11px] text-muted-foreground">{rs(r.value)}</span>
                </button>
              ))
            )}
            {!loading && items.length > 7 && (
              <button type="button" className={cn(linkBtn, "mt-2")} onClick={() => setAllItems(v => !v)}>{allItems ? "Show fewer" : `Show all ${items.length} items`}</button>
            )}
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 min-[56.25rem]:grid-cols-2">
        {/* Needs attention */}
        <div className={cn(card, "p-5 sm:p-6")}>
          <div className="mb-2">
            <h2 className={h2}>Needs attention</h2>
            <p className={sub}>Right now · only shows what has something waiting</p>
          </div>
          {loading ? (
            <div className="space-y-2">{Array.from({ length: 3 }, (_, i) => <Pulse key={i} className="h-12 w-full" />)}</div>
          ) : todos.length === 0 ? (
            <Empty>All clear. Nothing is waiting.</Empty>
          ) : (
            todos.map(t => (
              <button key={t.what} type="button" onClick={t.open} className={cn("group flex w-full cursor-pointer items-center gap-3.5 rounded-lg px-2 py-3 text-left transition-colors hover:bg-[var(--d-hover)]", rowLine)}>
                <span className="grid h-[30px] min-w-[38px] place-items-center rounded-lg bg-foreground px-2 text-sm font-black text-background">{money.format(t.n)}</span>
                <span className="min-w-0 flex-1 text-sm font-semibold text-foreground">
                  {t.what}
                  {t.note && <span className="block truncate text-[11px] font-normal text-muted-foreground">{t.note}</span>}
                </span>
                <span aria-hidden className="text-lg text-[var(--d-faint)] transition-transform group-hover:translate-x-0.5 group-hover:text-foreground">›</span>
              </button>
            ))
          )}
        </div>

        {/* Low stock */}
        <div className={cn(card, "p-5 sm:p-6")}>
          <div className="mb-2 flex items-start justify-between gap-2">
            <div>
              <h2 className={h2}>Low stock</h2>
              <p className={sub}>{loading ? "Loading…" : low.length ? `Showing ${Math.min(6, low.length)} of ${plural(low.length, "size", "sizes")}` : "Each size and colour below what you keep on hand"}</p>
            </div>
            <button type="button" className={ghost} onClick={() => setSheet({ kind: "low" })}>See all</button>
          </div>
          {loading ? (
            <div className="space-y-2">{Array.from({ length: 4 }, (_, i) => <Pulse key={i} className="h-10 w-full" />)}</div>
          ) : low.length === 0 ? (
            <Empty>Nothing is low.</Empty>
          ) : (
            low.slice(0, 6).map(l => <LowRow key={l.key} line={l} onIgnore={() => props.onIgnoreLow(l)} />)
          )}
        </div>
      </section>

      <Modal
        open={sheet !== null}
        onClose={() => setSheet(null)}
        size="md"
        title={sheetTitle(sheet)}
        description={sheetSub(sheet, { codTotal, codCount: work.cod.length, low: low.length, out: outOfStock.length, cash: cash.length })}
        footer={sheet?.kind === "orders" && sheet.link ? <Link href={sheet.link.href} className={cn(btn, "ml-auto")}>{sheet.link.label}</Link> : undefined}
      >
        <div className="px-5 pb-6 pt-3 text-sm sm:px-6">
          {sheet?.kind === "orders" && <OrderList list={sheet.list} now={now} split={sheet.split} amount={sheet.amount} />}
          {sheet?.kind === "cod" && (
            work.cod.length === 0 ? <Empty>No COD waiting.</Empty> : (
              <>
                {work.codWaiting.length > 0 && (
                  <>
                    <SectionHead left={`Not sent yet · ${work.codWaiting.length}`} right={rs(sum(work.codWaiting, s => courierCodAmount(s)))} />
                    <p className="mb-1 text-[11px] text-muted-foreground">Still in the studio. The money comes after they&apos;re sent and delivered.</p>
                    {work.codWaiting.map(s => <OrderRow key={s.id} sale={s} now={now} amount={courierCodAmount(s)} />)}
                  </>
                )}
                {work.codSent.length > 0 && (
                  <>
                    <SectionHead left={`With the courier · ${work.codSent.length}`} right={rs(sum(work.codSent, s => courierCodAmount(s)))} />
                    <p className="mb-1 text-[11px] text-muted-foreground">The courier collects this cash and pays it to you.</p>
                    {work.codSent.map(s => <OrderRow key={s.id} sale={s} now={now} amount={courierCodAmount(s)} />)}
                  </>
                )}
              </>
            )
          )}
          {sheet?.kind === "item" && <ItemSheet row={sheet.row} list={between(sheet.range[0], sheet.range[1]).filter(r => r.s.items.some(i => i.productId === sheet.row.productId)).map(r => r.s)} now={now} />}
          {sheet?.kind === "out" && (
            outOfStock.length === 0 ? <Empty>Nothing is out of stock.</Empty> : outOfStock.map(name => (
              <div key={name} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2.5", rowLine)}>
                <div className="min-w-0"><b className="font-semibold">{name}</b><div className="text-[11px] text-muted-foreground">0 pieces in every size</div></div>
                <Left qty={0} />
              </div>
            ))
          )}
          {sheet?.kind === "low" && <LowSheet low={low} ignored={ignoredLow} onIgnore={props.onIgnoreLow} onRestore={props.onRestoreLow} />}
          {sheet?.kind === "cash" && (
            cash.length === 0 ? <Empty>Nothing yet.</Empty> : cash.map(e => (
              <div key={e.id} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2.5", rowLine)}>
                <div className="min-w-0">
                  <b className="font-semibold">{e.kind === "count" ? "Counted" : "Taken out"} {rs(e.amount)}</b>
                  <div className="text-[11px] text-muted-foreground">{dayLabel(new Date(e.createdAt).getTime())}, {clock(new Date(e.createdAt).getTime())}{e.note ? ` · ${e.note}` : ""}</div>
                </div>
                <button type="button" className={cn(ghost, small)} onClick={() => { setSheet(null); props.onRemoveCash(e); }} title="Only if it was saved by mistake">Remove</button>
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}

function sheetTitle(sheet: Sheet | null) {
  if (!sheet) return "";
  if (sheet.kind === "orders") return sheet.title;
  if (sheet.kind === "cod") return "COD to collect";
  if (sheet.kind === "item") return sheet.row.name;
  if (sheet.kind === "out") return "Out of stock";
  if (sheet.kind === "low") return "Low stock";
  return "Cash counter history";
}
function sheetSub(sheet: Sheet | null, n: { codTotal: number; codCount: number; low: number; out: number; cash: number }) {
  if (!sheet) return undefined;
  if (sheet.kind === "orders") return `${plural(sheet.list.filter(s => countsAsOrder(s)).length, "order", "orders")} · ${rs(sum(sheet.list, s => sheet.amount?.(s) ?? s.totalAmount))}`;
  if (sheet.kind === "cod") return `${plural(n.codCount, "order", "orders")} · ${rs(n.codTotal)} · right now`;
  if (sheet.kind === "item") return sheet.periodName;
  if (sheet.kind === "out") return `${plural(n.out, "product", "products")} with no pieces left in any size`;
  if (sheet.kind === "low") return `${plural(n.low, "size", "sizes")} below what you keep on hand`;
  return "Counts and cash taken out. Remove one only if it was saved by mistake.";
}

/* ── Small parts ── */

const statBox = "flex w-full flex-col p-3.5 text-left sm:p-5";
const statValue = "mt-1 break-words text-lg font-black tracking-tight text-foreground sm:text-2xl";
const statNote = "mt-1.5 text-[11px] text-muted-foreground";

function StatHead({ label, icon: Icon }: { label: string; icon: typeof Store }) {
  return (
    <span className="mb-2 flex w-full items-center justify-between gap-2">
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-border text-muted-foreground"><Icon size={15} strokeWidth={1.8} /></span>
    </span>
  );
}

function StatButton({ label, icon, onClick, more, children }: { label: string; icon: typeof Store; onClick: () => void; more: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn(card, statBox, clickable, "group")}>
      <StatHead label={label} icon={icon} />
      {children}
      <span className="mt-auto inline-flex gap-1 pt-3 text-[11px] font-semibold text-primary group-hover:underline">{more}</span>
    </button>
  );
}

/** How many are left: the word says it, a small dot marks it. Red only for none left. */
function Left({ qty }: { qty: number }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-bold", qty > 0 ? "text-foreground" : "text-[var(--d-bad)]")}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: qty > 0 ? "var(--d-warn)" : "currentColor" }} />
      {qty > 0 ? `${qty} left` : "None left"}
    </span>
  );
}

function LowRow({ line, onIgnore, onRestore }: { line: LowStockLine; onIgnore?: () => void; onRestore?: () => void }) {
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2.5 py-2.5", rowLine)}>
      <div className="min-w-0">
        <div className="truncate text-xs font-semibold text-foreground">{line.name}</div>
        <div className="truncate text-[11px] text-muted-foreground">{line.variant || line.sku} · min {line.min}</div>
      </div>
      <Left qty={line.quantity} />
      {onIgnore && <button type="button" className={cn(ghost, small)} onClick={onIgnore} title="Hide until it's restocked">Ignore</button>}
      {onRestore && <button type="button" className={cn(ghost, small)} onClick={onRestore} title="Show this alert again">Restore</button>}
    </div>
  );
}

function LowSheet({ low, ignored, onIgnore, onRestore }: { low: LowStockLine[]; ignored: LowStockLine[]; onIgnore: (l: LowStockLine) => void; onRestore: (l: LowStockLine) => void }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "none" | "some">("all");
  const none = low.filter(l => l.quantity <= 0).length;
  const q = query.trim().toLowerCase();
  const list = low.filter(l =>
    (filter === "all" || (filter === "none" ? l.quantity <= 0 : l.quantity > 0)) &&
    (!q || `${l.name} ${l.variant} ${l.sku}`.toLowerCase().includes(q)),
  );
  return (
    <>
      <input
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder="Search a product, size or colour"
        aria-label="Search low stock"
        className="mb-2 w-full rounded-[9px] border border-border bg-card px-3 py-2 text-[14px] text-foreground outline-none focus:border-foreground"
      />
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <Seg label="Filter" value={filter} onChange={setFilter} options={[{ key: "all", label: "All" }, { key: "none", label: `None left (${none})` }, { key: "some", label: `A few left (${low.length - none})` }]} />
        <span className="text-[11px] text-muted-foreground">{plural(list.length, "size", "sizes")}</span>
      </div>
      {list.length ? list.map(l => <LowRow key={l.key} line={l} onIgnore={() => onIgnore(l)} />) : <Empty>No sizes match.</Empty>}
      {ignored.length > 0 && (
        <>
          <SectionHead left={`Ignored until restocked · ${ignored.length}`} />
          {ignored.map(l => <LowRow key={l.key} line={l} onRestore={() => onRestore(l)} />)}
        </>
      )}
    </>
  );
}

function ItemSheet({ row, list, now }: { row: ItemRow; list: Sale[]; now: number }) {
  const sizes = new Map<string, number>();
  for (const s of list) for (const i of s.items) if (i.productId === row.productId) {
    const v = i.variant?.trim() || "One size";
    sizes.set(v, (sizes.get(v) ?? 0) + i.quantity);
  }
  const box = "rounded-[10px] border border-border px-2.5 py-2";
  return (
    <>
      <div className="mb-2.5 mt-0.5 grid grid-cols-4 gap-1.5">
        <div className={box}><b className="block text-base font-black">{row.pcs}</b><span className="text-[11px] text-muted-foreground">pieces</span></div>
        <div className={box}><b className="block text-base font-black">{row.shop}</b><span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Swatch shop /> shop</span></div>
        <div className={box}><b className="block text-base font-black">{row.online}</b><span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Swatch shop={false} /> online</span></div>
        <div className={box}><b className="block text-base font-black">{short(row.value)}</b><span className="text-[11px] text-muted-foreground">Rs. value</span></div>
      </div>
      <SectionHead left="Sizes sold" />
      <div className="mb-1.5 flex flex-wrap gap-1.5">
        {[...sizes].sort((a, b) => b[1] - a[1]).map(([v, n]) => (
          <span key={v} className="rounded-lg border border-border bg-card px-2.5 py-[3px] text-xs">{v}<b className="ml-1">×{n}</b></span>
        ))}
      </div>
      <SectionHead left={`Orders with this item · ${list.length}`} />
      {list.map(s => <OrderRow key={s.id} sale={s} now={now} />)}
    </>
  );
}

