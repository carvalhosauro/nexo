import { sql } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { chatRoutes } from '../chat/routes';
import { DomainError } from '../decisions/types';
import type { Deps } from '../deps';
import { webRoutes } from '../web/routes';
import { apiRoutes } from './api';
import { pluginRoutes } from './plugin';
import { STATUS } from './status';

const isApi = (c: Context) => c.req.path.startsWith('/api/');

export function createApp(deps: Deps): Hono {
  const app = new Hono();
  app.use(bodyLimit({ maxSize: 1024 * 1024 }));
  app.use(async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
    c.header('X-Frame-Options', 'DENY');
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
    );
  });
  app.get('/healthz', async (c) => {
    const answer = deps.db.execute(sql`select 1`).then(
      () => true,
      () => false,
    );
    const ok = await Promise.race([answer, Bun.sleep(3000).then(() => false)]);
    return c.text(ok ? 'ok' : 'database unavailable', ok ? 200 : 503);
  });
  app.route('/api/v1', apiRoutes(deps));
  app.route('/', pluginRoutes(deps.env.publicUrl));
  app.route('/', chatRoutes(deps));
  if (!deps.env.chat) app.post('/webhooks/google-chat', (c) => c.body(null, 404));
  app.route('/', webRoutes(deps));

  app.notFound((c) =>
    isApi(c)
      ? c.json({ error: { code: 'not_found', message: 'Rota inexistente' } }, 404)
      : c.text('404', 404),
  );
  app.onError((error, c) => {
    // Raised by Hono itself: a form from another site, a body over the limit.
    if (error instanceof HTTPException) {
      const message = 'Pedido recusado';
      return isApi(c)
        ? c.json({ error: { code: 'invalid', message } }, error.status)
        : c.text(message, error.status);
    }
    if (!(error instanceof DomainError)) {
      console.error(c.req.method, c.req.path, error);
      const message = 'Erro interno';
      return isApi(c)
        ? c.json({ error: { code: 'internal', message } }, 500)
        : c.text(message, 500);
    }
    const { code, message } = error;
    return isApi(c)
      ? c.json({ error: { code, message } }, STATUS[code])
      : c.text(message, STATUS[code]);
  });
  return app;
}
