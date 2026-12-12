import type { Counted } from './events.ts';

/** Add to today's totals. */
export async function record(db: D1Database, now: number, items: Counted[]): Promise<void> {
  const day = new Date(now).toISOString().slice(0, 10);
  for (const { event, detail, value } of items) {
    await db
      .prepare('INSERT INTO daily_counts (day, event, detail, count, total) VALUES (?, ?, ?, 1, ?) ON CONFLICT(day, event, detail) DO UPDATE SET count = count + 1, total = total + excluded.total')
      .bind(day, event, detail, value)
      .run();
  }
}
