import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createScheduledFutureSale } from "@/app/actions";
import { db } from "@/lib/db";
import { isYmd, nepalToday, type FutureOrderData } from "@/lib/futureOrders";

// Runs at 00:00 Nepal time (18:15 UTC) and moves scheduled orders due today.
export const maxDuration = 60;

const digest = (value: string) => createHash("sha256").update(value).digest();

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  return Boolean(secret) && timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET isn't set." }, { status: 503 });

  const today = nepalToday();
  try {
    const rows = await db.futureOrder.findMany({
      where: { data: { path: ["kind"], equals: "scheduled" } },
      select: { id: true, data: true },
      orderBy: { createdAt: "asc" },
    });
    const due = rows.filter(({ data }) => {
      const saved = data as unknown as FutureOrderData;
      return isYmd(saved.sendOn) && saved.sendOn <= today;
    });

    let moved = 0;
    const failed: { id: string; message: string }[] = [];
    for (const row of due) {
      const result = await createScheduledFutureSale(row.id, secret);
      if (result.ok) {
        moved += 1;
      } else {
        failed.push({ id: row.id, message: result.message });
        console.error("[future-orders-cron] Could not move scheduled order", row.id, result.message);
      }
    }

    if (failed.length > 0) {
      return NextResponse.json({ ok: false, date: today, moved, failed }, { status: 500 });
    }
    return NextResponse.json({ ok: true, date: today, moved });
  } catch (error) {
    console.error("[future-orders-cron] Failed to process scheduled orders", error);
    return NextResponse.json({ error: "Could not process scheduled orders." }, { status: 500 });
  }
}
