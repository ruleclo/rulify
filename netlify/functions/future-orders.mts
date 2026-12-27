// Runs at 00:00 Nepal time (18:15 UTC) and asks Rulify to move the scheduled
// orders due today. On Vercel, vercel.json does the same job.
export default async () => {
  const res = await fetch(`${process.env.URL}/api/cron/future-orders`, {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  if (!res.ok) throw new Error(`Future orders job failed: ${res.status} ${await res.text()}`);
};

export const config = { schedule: "15 18 * * *" };
