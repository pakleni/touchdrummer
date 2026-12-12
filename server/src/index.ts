import { Hono } from 'hono';

export type Env = { DB: D1Database };

export const app = new Hono<{ Bindings: Env }>();

// Answers whether the Worker is up and can reach its database. It reports nothing else.
app.get('/api/health', async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1').first();
  } catch {
    return c.json({ ok: false, db: false }, 503);
  }
  return c.json({ ok: true, db: true });
});

app.notFound((c) => c.json({ error: 'not found' }, 404));

// Never leak internals: log the cause, answer with a plain 500.
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'internal error' }, 500);
});

export default app;
