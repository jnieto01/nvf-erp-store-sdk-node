import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sign } from 'nvf-erp-store-sdk';
import { createServer } from './server.js';
import { Store } from './store.js';

const secret = 'whsec_prueba';
const hook = 'https://sandbox.example.test/api/sandbox/v1/hooks/webstore/canal';

async function setup(answer = () => 200) {
  const sent = [];
  const transport = async (url, headers, body) => {
    sent.push({ url, headers, body: JSON.parse(body) });
    return answer();
  };
  const store = new Store({ webhookUrl: hook, secret, clientOptions: { transport, maxAttempts: 1 } });
  const srv = createServer(store);
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = () => `http://127.0.0.1:${srv.address().port}`;
  const push = (eventId, type, data) => {
    const body = JSON.stringify({ type, data });
    const ts = String(Math.floor(Date.now() / 1000));
    return fetch(`${base()}/nvf/push`, {
      method: 'POST',
      headers: { 'X-NVF-Event-Id': eventId, 'X-NVF-Timestamp': ts, 'X-NVF-Signature': sign(secret, ts, body), 'X-NVF-Version': '1' },
      body,
    });
  };
  const post = (path, form) => fetch(`${base()}${path}`, { method: 'POST', body: new URLSearchParams(form), redirect: 'manual' });
  return { store, sent, push, post, close: () => srv.close() };
}

test('arma el catálogo con lo que manda el ERP y vende con el SKU y el id del canal', async (t) => {
  const s = await setup();
  t.after(s.close);
  assert.equal((await s.push('e1', 'product', { externalId: '1001', sku: 'CAFE', title: 'Café', active: true, images: [{ path: '/api/sandbox/v1/media/cafe.png' }] })).status, 200);
  await s.push('e2', 'price', { sku: 'CAFE', price: '10.50', currency: 'ARS' });
  await s.push('e3', 'stock', { sku: 'CAFE', qty: '7' });
  const p = s.store.data.products.CAFE;
  assert.equal(p.image, 'https://sandbox.example.test/api/sandbox/v1/media/cafe.png');
  assert.deepEqual([p.price, p.stock, p.active], ['10.50', '7', true]);

  assert.equal((await s.post('/comprar', { sku: 'CAFE', qty: '2' })).status, 303);
  const order = s.sent.at(-1);
  assert.equal(order.body.type, 'order');
  assert.equal(order.headers['X-NVF-Event-Id'], 'order-T-00001-1');
  assert.deepEqual(order.body.data.lines[0], { id: '1001', variantId: '', sku: 'CAFE', title: 'Café', qty: '2', unitPrice: '10.50' });
  assert.equal(order.body.data.total, '21.00');

  // El ERP cambia el estado; el mismo aviso otra vez no se aplica dos veces
  await s.push('e4', 'order', { externalId: 'T-00001', number: 'PRUEBA-000001', status: 'invoiced', invoice: 'F-1' });
  s.store.data.orders['T-00001'].status = 'tocado';
  assert.equal((await s.push('e4', 'order', { externalId: 'T-00001', number: 'PRUEBA-000001', status: 'invoiced' })).status, 200);
  assert.equal(s.store.data.orders['T-00001'].status, 'tocado');

  // Un pedido que la tienda no conoce: 500 para que el ERP lo reintente
  assert.equal((await s.push('e5', 'order', { externalId: 'NO', status: 'shipped' })).status, 500);
});

test('«Probar conexión» dice si respondió el sandbox', async (t) => {
  const s = await setup();
  t.after(s.close);
  s.store.client = new (await import('nvf-erp-store-sdk')).Client(hook, secret, { transport: async () => ({ status: 200, body: '{"mode":"sandbox"}' }) });
  await s.post('/probar', {});
  assert.equal(s.store.data.mode, 'sandbox');
  assert.match(s.store.data.log[0].text, /sandbox/);
});

test('lo que no llega queda pendiente y se reenvía con el mismo id', async (t) => {
  let up = false;
  const s = await setup(() => (up ? 200 : 503));
  t.after(s.close);
  await s.push('e1', 'product', { externalId: '1', sku: 'A', title: 'A', active: true });
  await s.push('e2', 'price', { sku: 'A', price: '1', currency: 'ARS' });
  await s.post('/comprar', { sku: 'A' });
  assert.equal(s.store.data.pending.length, 1);
  up = true;
  await s.post('/reenviar', {});
  assert.equal(s.store.data.pending.length, 0);
  assert.equal(s.sent.at(-1).headers['X-NVF-Event-Id'], s.sent.at(-2).headers['X-NVF-Event-Id']);
});

test('rechaza lo que no firmó el ERP', async (t) => {
  const s = await setup();
  t.after(s.close);
  const body = JSON.stringify({ type: 'stock', data: { sku: 'A', qty: '1' } });
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await s.push('x', 'stock', { sku: 'A', qty: '1' });
  assert.equal(res.status, 200);
  const forged = await fetch(res.url, { method: 'POST', headers: { 'X-NVF-Event-Id': 'y', 'X-NVF-Timestamp': ts, 'X-NVF-Signature': sign('otro', ts, body) }, body });
  assert.equal(forged.status, 401);
});
