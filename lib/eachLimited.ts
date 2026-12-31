/** Runs `work` for every item, at most `limit` at a time. `work` handles its own errors. */
export async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  const queue = items.values();
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (const item of queue) await work(item);
  }));
}
