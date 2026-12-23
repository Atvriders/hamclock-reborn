// The page itself, for an install without nginx: when the site has been built next
// to the server, one process serves both on one address. The server's own Docker
// image has no page in it, so there this does nothing.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env.js';

export const WEB_DIR = env('WEB_DIR')
  ? path.resolve(env('WEB_DIR'))
  : fileURLToPath(new URL('../../dist', import.meta.url));

/** Says whether there is a page to serve. */
export function mountPage(app, dir = WEB_DIR) {
  if (!fs.existsSync(path.join(dir, 'index.html'))) return false;
  // Built files carry their version in their name; everything else is asked for anew, or a browser
  // would keep a page that names files the next version no longer has
  app.use('/assets', express.static(path.join(dir, 'assets'), { immutable: true, maxAge: '1y', index: false }), (_req, res) => void res.status(404).end());
  app.use(express.static(dir, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  return true;
}
