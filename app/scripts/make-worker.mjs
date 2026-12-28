// Pack the production build into one Cloudflare Worker module that serves
// the static app. Run after npm run build:
//   node app/scripts/make-worker.mjs > /tmp/fareline-worker.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '../dist');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json'
};
const assets = {};
function walk(dir, prefix = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const route = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) walk(full, route);
    else assets[route] = {
      type: types[path.extname(entry.name)] || 'application/octet-stream',
      body: fs.readFileSync(full).toString('base64')
    };
  }
}
walk(dist);
console.log(`const ASSETS = ${JSON.stringify(assets)};
function decode(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export default {
  async fetch(request) {
    const url = new URL(request.url);
    const route = url.pathname === '/' ? '/index.html' : url.pathname;
    const asset = ASSETS[route] || ASSETS['/index.html'];
    return new Response(decode(asset.body), {
      headers: {
        'content-type': asset.type,
        'cache-control': route === '/index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer'
      }
    });
  }
};`);
