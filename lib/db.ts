import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

declare global {
  var prisma: PrismaClient | undefined;
}

/**
 * Talks to Postgres through the `pg` driver instead of Prisma's own connection.
 * The database is far from the server, and behind Supabase's pooler Prisma's own
 * connection (`pgbouncer=true`) makes about five trips per statement; this makes
 * one. It names no prepared statements, so the pooler is safe with it.
 */
function connect() {
  // Not set while building: nothing connects until the first query.
  const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
  const local = url !== null && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  // Prisma-only options such as pgbouncer=true mean nothing to pg.
  if (url) url.search = "";
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url?.href,
      max: 5,
      // Opening a connection costs several trips, so keep it between clicks, but not for
      // long: Netlify pauses the server between requests, and one can die unnoticed.
      idleTimeoutMillis: 2 * 60 * 1000,
      // Gives up on a dead connection, which is then replaced, instead of waiting forever.
      // Longer than a sale normally waits for its turn to be numbered.
      query_timeout: 15_000,
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
      // Always encrypted. Supabase signs its own certificate, so, as before, it isn't checked against public ones.
      ssl: local ? false : { rejectUnauthorized: false },
    }),
  });
}

export const db = globalThis.prisma || connect();

if (process.env.NODE_ENV !== "production") {
  globalThis.prisma = db;
}
