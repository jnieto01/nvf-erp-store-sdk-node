// node --env-file-if-exists=.env server.js  →  http://127.0.0.1:4840
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { page } from './page.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createServer(store) {
  const push = store.receiver.nodeHandler((n) => store.apply(n), store.idempotency);
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://tienda');
    try {
      if (url.pathname === '/nvf/push') return await push(req, res); // lo que manda el ERP
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src *; form-action 'self'" });
        return res.end(page(store.data));
      }
      if (req.method === 'POST') {
        const form = new URLSearchParams(await text(req));
        const actions = {
          '/probar': () => store.ping(),
          '/comprar': () => store.buy(form.get('sku') ?? '', form.get('qty') || '1'),
          '/pagar': () => store.pay(form.get('id') ?? ''),
          '/mensaje': () => store.write(form.get('id') ?? '', form.get('body') ?? ''),
          '/reenviar': () => store.retry(),
        };
        if (actions[url.pathname]) {
          await actions[url.pathname]();
          res.writeHead(303, { Location: '/' });
          return res.end();
        }
      }
      res.writeHead(404).end();
    } catch (e) {
      console.error(e);
      res.writeHead(500).end();
    }
  });
}

function text(req) {
  return new Promise((ok, fail) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', (d) => {
      s += d;
      if (s.length > 64 * 1024) req.destroy();
    });
    req.on('end', () => ok(s)).on('error', fail);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { NVF_WEBHOOK_URL, NVF_WEBHOOK_SECRET, HOST = '127.0.0.1', PORT = '4840' } = process.env;
  if (!NVF_WEBHOOK_URL || !NVF_WEBHOOK_SECRET) {
    console.error('Faltan NVF_WEBHOOK_URL y NVF_WEBHOOK_SECRET: copiar .env.example como .env y completarlo.');
    process.exit(1);
  }
  const store = new Store({ webhookUrl: NVF_WEBHOOK_URL, secret: NVF_WEBHOOK_SECRET, dataFile: path.join(here, 'data', 'tienda.json') });
  createServer(store).listen(Number(PORT), HOST, () => {
    console.log(`Tienda de ejemplo en http://${HOST}:${PORT}`);
    console.log(`Dirección para recibir cambios: <dirección pública de esta tienda>/nvf/push`);
  });
}
