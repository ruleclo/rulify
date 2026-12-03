"use server";

import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { requireTenant } from "@/lib/tenant";
import type { Tenant } from "@/lib/tenant";
import { guarded, UserError } from "@/lib/actions/result";
import { logActivity } from "@/lib/actions/helpers";
import { isOwnerPassword, ownerPassword, signOwnerToken, unlockEnds, verifyOwnerToken } from "@/lib/ownerAccess";
import { OWNER_COOKIE, OWNER_HINT_COOKIE } from "@/lib/ownerPaths";

// Settings → Dashboard & Analytics: unlocking them on this device with the
// owner password, and locking them again. See lib/ownerPaths.ts.

/** A wrong password waits this long before answering, so guessing is slow. */
const WRONG_PASSWORD_DELAY_MS = 1500;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function checkOwnerPassword(
  tenant: Pick<Tenant, "storeId">,
  password: string,
  failureAction: string,
  failureDetails: string
) {
  if (!ownerPassword()) throw new UserError("The owner password isn't set up on the server yet.");
  if (typeof password !== "string" || !password.trim()) throw new UserError("Enter the owner password.");
  if (await isOwnerPassword(password)) return;

  await logActivity(tenant, failureAction, failureDetails);
  await wait(WRONG_PASSWORD_DELAY_MS);
  throw new UserError("That's not the owner password.");
}

async function setUnlockCookies(until: number) {
  const jar = await cookies();
  const common = { path: "/", sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", expires: new Date(until) };
  jar.set(OWNER_COOKIE, await signOwnerToken(until), { ...common, httpOnly: true });
  jar.set(OWNER_HINT_COOKIE, String(until), { ...common, httpOnly: false });
}

async function clearUnlockCookies() {
  const jar = await cookies();
  jar.delete(OWNER_COOKIE);
  jar.delete(OWNER_HINT_COOKIE);
}

async function requireOwnerUnlock() {
  const jar = await cookies();
  if (!(await verifyOwnerToken(jar.get(OWNER_COOKIE)?.value))) {
    throw new UserError("Unlock Dashboard and Analytics on this device before revealing financial details.");
  }
}

/** Unlocks Dashboard and Analytics on this device, with the owner password. */
export async function unlockOwnerPages(password: string) {
  return guarded("Could not unlock Dashboard and Analytics.", async () => {
    const tenant = await requireTenant();
    await checkOwnerPassword(tenant, password, "Owner unlock refused", "Someone typed a wrong owner password to unlock Dashboard and Analytics.");

    const until = unlockEnds();
    await setUnlockCookies(until);
    await logActivity(tenant, "Owner pages unlocked", "Dashboard and Analytics were unlocked on a device.");
    return { until };
  });
}

/** Checks the same owner password without unlocking Dashboard or Analytics. */
export async function verifyOwnerPassword(password: string) {
  return guarded("Could not check the owner password.", async () => {
    const tenant = await requireTenant();
    await requireOwnerUnlock();
    await checkOwnerPassword(
      tenant,
      password,
      "Owner password check refused",
      "Someone typed a wrong password to reveal protected financial details."
    );
    return { verified: true };
  });
}

/** Returns a product's cost figures only after checking the owner password. */
export async function revealProductCost(productId: string, password: string) {
  return guarded("Could not show this product's cost details.", async () => {
    const tenant = await requireTenant();
    if (typeof productId !== "string" || !productId.trim()) throw new UserError("Choose a product to reveal its cost details.");
    await requireOwnerUnlock();
    await checkOwnerPassword(tenant, password, "Product cost reveal refused", "Someone entered a wrong password to reveal product cost details.");

    const product = await db.product.findFirst({
      where: { id: productId, storeId: tenant.storeId },
      select: { costPrice: true, sellingPrice: true },
    });
    if (!product) throw new UserError("That product no longer exists. Refresh and try again.");
    return {
      costPrice: product.costPrice,
      margin: product.sellingPrice > 0 ? Math.round(((product.sellingPrice - product.costPrice) / product.sellingPrice) * 100) : 0,
    };
  });
}

/** Locks Dashboard and Analytics on this device again. No password needed. */
export async function lockOwnerPages() {
  return guarded("Could not lock Dashboard and Analytics.", async () => {
    const tenant = await requireTenant();
    await clearUnlockCookies();
    await logActivity(tenant, "Owner pages locked", "Dashboard and Analytics were locked on a device.");
    return { locked: true };
  });
}

/**
 * Whether this device is really unlocked, according to the signed cookie, and
 * the page's hint brought in line with that (it may be stale after the owner
 * password changed, or missing after cookies were cleared).
 */
export async function getOwnerAccess() {
  return guarded("Could not check the owner lock.", async () => {
    await requireTenant();
    const jar = await cookies();
    const until = await verifyOwnerToken(jar.get(OWNER_COOKIE)?.value);
    if (until) {
      if (jar.get(OWNER_HINT_COOKIE)?.value !== String(until)) await setUnlockCookies(until);
    } else if (jar.get(OWNER_COOKIE) || jar.get(OWNER_HINT_COOKIE)) {
      await clearUnlockCookies();
    }
    return { unlocked: until !== null, until, configured: ownerPassword() !== null };
  });
}
