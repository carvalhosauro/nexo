import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import type { Deps } from '../http/app';
import { authRoutes } from './auth';

export function webRoutes(deps: Deps): Hono {
  const app = new Hono();
  app.use(csrf({ origin: new URL(deps.env.publicUrl).origin }));
  app.route('/', authRoutes(deps));
  return app;
}
