import { NextResponse } from "next/server";
import { getTenant } from "@/lib/tenant";
import { isWebsiteDiscount } from "@/lib/websiteDiscounts";

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The website's discounts right now, for the till. A plain GET like the bell's
 * feed, so it never waits behind a save. Nothing is stored in Rulify.
 */
export async function GET() {
  const tenant = await getTenant().catch(() => null);
  if (!tenant) return reply({ error: "Please sign in again." }, 401);
  const secret = process.env.WEBSITE_ORDERS_SECRET;
  // Only the store connected to the website has website discounts.
  if (!secret || tenant.storeId !== process.env.WEBSITE_ORDERS_STORE_ID) return reply({ discounts: [] });
  try {
    const res = await fetch(new URL("/api/rulify/discounts", process.env.WEBSITE_URL || "https://www.ruleclo.com"), {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`the website answered ${res.status}`);
    const { discounts } = (await res.json()) as { discounts?: unknown };
    if (!Array.isArray(discounts)) throw new Error("unexpected answer");
    return reply({ discounts: discounts.filter(isWebsiteDiscount) });
  } catch (err) {
    console.error("[website-discounts] unavailable:", err);
    return reply({ error: "Couldn't get the website's discounts." }, 502);
  }
}
