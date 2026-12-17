import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { inspect } from 'node:util';
import { after, before, describe, test } from 'node:test';
import {
  fetchTransport,
  Client,
  InvalidNoticeError,
  MemoryStore,
  Protocol,
  Receiver,
  RejectedError,
  TransportError,
  UnavailableError,
  eventIdOf,
  sign,
  signatureMatches,
} from '../src/index.js';

const URL_ERP = 'https://erp.example.com/api/erp/public/v1/hooks/webstore/canal';
const SECRET = 'whsec_test_' + 'x'.repeat(24);

/** Un transporte falso: responde los códigos dados (200 al terminarse); null = sin red. */
function fake(...answers) {
  const calls = [];
  const slept = [];
  const transport = async (url, headers, body) => {
    calls.push({ url, headers, body });
    const a = answers.length ? answers.shift() : 200;
    if (a === null) {
      throw new TransportError('sin red');
    }
    return a;
  };
  const client = new Client(URL_ERP, SECRET, { transport, sleep: async (ms) => void slept.push(ms), clock: () => 1800000000 });
  return { client, calls, slept };
}

describe('firma', () => {
  test('el caso de ejemplo de la guía (igual en Go, TypeScript y PHP)', () => {
    const body = '{"type":"order","data":{"id":"1001"}}';
    assert.equal(sign('whsec_ejemplo', '1800000000', body), 'sha256=a74fac343ab64eac50d6627c81407a8befdd5816defb2031b04a3778bce161cb');
    assert.ok(signatureMatches('whsec_ejemplo', '1800000000', Buffer.from(body), 'sha256=a74fac343ab64eac50d6627c81407a8befdd5816defb2031b04a3778bce161cb'));
    assert.ok(!signatureMatches('whsec_ejemplo', '1800000001', body, 'sha256=a74fac343ab64eac50d6627c81407a8befdd5816defb2031b04a3778bce161cb'));
    assert.ok(!signatureMatches('whsec_ejemplo', '1800000000', body, 'sha256=corta'));
  });

  test('el id de evento sale del contenido, como en PHP', () => {
    const body = Client.body('order', { id: '1001' });
    assert.equal(body, '{"type":"order","data":{"id":"1001"}}');
    assert.equal(eventIdOf('order', body), eventIdOf('order', body));
    assert.notEqual(eventIdOf('order', body), eventIdOf('payment', body));
    assert.match(eventIdOf('order', body), /^ev_[0-9a-f]{64}$/);
  });
});

describe('Client', () => {
  test('envía un pedido firmado con los encabezados del protocolo', async () => {
    const { client, calls } = fake(200);
    const id = await client.sendOrder({ id: '1001', status: 'received', currency: 'USD', total: '21.00', lines: [{ sku: 'A', qty: 2, unitPrice: '10.50' }] });
    const [c] = calls;
    assert.equal(c.url, URL_ERP);
    assert.equal(c.headers['X-NVF-Event-Id'], id);
    assert.equal(c.headers['X-NVF-Timestamp'], '1800000000');
    assert.equal(c.headers['X-NVF-Version'], '1');
    assert.equal(c.headers['X-NVF-Signature'], sign(SECRET, '1800000000', c.body));
    assert.match(c.headers['User-Agent'], /^nvf-erp-store-sdk-node\//);
    assert.equal(JSON.parse(c.body).type, 'order');
    assert.equal(id, eventIdOf('order', c.body));
  });

  test('reintenta 503 y sin red con el mismo id, esperando 2 s y 4 s', async () => {
    const { client, calls, slept } = fake(503, null, 200);
    await client.sendPayment({ id: 'pay_1', status: 'approved', amount: '21.00' });
    assert.equal(calls.length, 3);
    assert.equal(new Set(calls.map((c) => c.headers['X-NVF-Event-Id'])).size, 1);
    assert.deepEqual(slept, [2000, 4000]);
  });

  test('un 4xx no se reintenta', async () => {
    const { client, calls } = fake(401);
    const e = await assert.rejects(client.sendMessage({ conversationId: 'c', id: 'm', body: 'hola' }), RejectedError);
    assert.equal(calls.length, 1);
    void e;
  });

  test('408 y 429 sí se reintentan', async () => {
    const { client, calls } = fake(408, 429, 200);
    await client.send('order', { id: '1' });
    assert.equal(calls.length, 3);
  });

  test('agotados los intentos: UnavailableError con id y cuerpo para reenviar', async () => {
    const { client, calls } = fake(500, 502, 503, 200);
    let err;
    await client.sendOrder({ id: '7' }).catch((e) => (err = e));
    assert.ok(err instanceof UnavailableError);
    assert.equal(err.attempts, 3);
    assert.equal(err.lastStatus, 503);
    await client.resend(err.eventId, err.body);
    assert.equal(calls[3].headers['X-NVF-Event-Id'], err.eventId);
    assert.equal(calls[3].body, err.body);
  });

  test('ping: un intento, sin cambiar nada, id nuevo cada vez', async () => {
    const { client, calls } = fake(200, 503, 401);
    assert.equal(await client.ping(), 'erp'); // el ERP responde 200 vacío
    assert.equal(calls[0].body, '{"type":"ping","data":{}}');
    await assert.rejects(client.ping(), UnavailableError);
    const e = await client.ping().catch((x) => x);
    assert.ok(e instanceof RejectedError && e.status === 401);
    assert.equal(calls.length, 3);
    assert.notEqual(calls[0].headers['X-NVF-Event-Id'], calls[1].headers['X-NVF-Event-Id']);
  });

  test('ping dice si respondió el sandbox; transportes de 0.1 (solo el código) siguen andando', async () => {
    const answers = [{ status: 200, body: '{"mode":"sandbox"}' }, { status: 200, body: 'no es json' }, { status: 200 }, 200];
    const client = new Client('https://erp.example/hook', 'whsec_x', { transport: async () => answers.shift(), sleep: async () => {} });
    assert.equal(await client.ping(), 'sandbox');
    assert.equal(await client.ping(), 'erp');
    assert.equal(await client.ping(), 'erp');
    assert.equal(await client.ping(), 'erp');
  });

  test('fetchTransport devuelve el código y el cuerpo', async (t) => {
    const srv = createServer((req, res) => res.end('{"mode":"sandbox"}'));
    await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
    t.after(() => srv.close());
    const r = await fetchTransport(`http://127.0.0.1:${srv.address().port}/`, {}, '{}', 2000);
    assert.deepEqual(r, { status: 200, body: '{"mode":"sandbox"}' });
    const client = new Client(`http://127.0.0.1:${srv.address().port}/`, 'whsec_x');
    assert.equal(await client.ping(), 'sandbox');
  });

  test('revisa los datos antes de enviar', async () => {
    const { client, calls } = fake();
    await assert.rejects(client.sendOrder({ id: '1', total: 21.5 }), /texto decimal/);
    await assert.rejects(client.sendOrder({ id: '1', status: 'pagado' }), /status/);
    await assert.rejects(client.sendOrder({ id: '' }), /id es obligatorio/);
    await assert.rejects(client.sendOrder({ id: '1', currency: 'dólar' }), /currency/);
    await assert.rejects(client.sendOrder({ id: '1', lines: [{ qty: '1', unitPrice: 'diez' }] }), /lines\[0\]\.unitPrice/);
    await assert.rejects(client.sendPayment({ id: 'p' }), /status es obligatorio/);
    // Pago Móvil: VES, el teléfono del pagador y la referencia del banco
    const pm = { id: 'pm', status: 'approved', currency: 'VES', amount: '58.00' };
    await assert.rejects(client.sendPayment({ ...pm, mobile: '123456' }), /payment\.mobile debe ser un objeto/);
    await assert.rejects(client.sendPayment({ ...pm, currency: 'USD', mobile: { phone: '04141234567', reference: '123456' } }), /VES/);
    await assert.rejects(client.sendPayment({ ...pm, mobile: { phone: '0414', reference: '123456' } }), /mobile\.phone/);
    await assert.rejects(client.sendPayment({ ...pm, mobile: { phone: '04141234567', reference: '12' } }), /mobile\.reference/);
    await assert.rejects(client.sendMessage({ conversationId: 'c', id: 'm', body: ' ' }), /body/);
    await assert.rejects(client.send('order', { id: '1' }, 'con espacio'), /Id de evento/);
    await assert.rejects(client.send('order', { big: 'x'.repeat(1024 * 1024) }), /1 MB/);
    await client.sendOrder({ id: '1', total: 21, customer: null, notes: null });
    await client.sendPayment({ ...pm, mobile: { phone: '0414-123.45.67', reference: '123456' } });
    assert.equal(calls.length, 2);
    assert.deepEqual(JSON.parse(calls[1].body).data.mobile, { phone: '0414-123.45.67', reference: '123456' });
  });

  test('constructor: dirección, secreto y límites', () => {
    assert.throws(() => new Client('ftp://erp', SECRET), /http/);
    assert.throws(() => new Client('no es una url', SECRET), /http/);
    assert.throws(() => new Client('https://user:pass@erp.example.com/x', SECRET), /http/);
    assert.throws(() => new Client(URL_ERP, ''), /secreto/);
    assert.throws(() => new Client(URL_ERP, SECRET, { maxAttempts: 0 }), /maxAttempts/);
  });

  test('el secreto no aparece al imprimir ni serializar', () => {
    const { client } = fake();
    assert.ok(!inspect(client).includes(SECRET));
    assert.ok(!JSON.stringify(client).includes(SECRET));
    assert.ok(!inspect(new Receiver(SECRET)).includes(SECRET));
    assert.ok(!JSON.stringify(new Receiver(SECRET)).includes(SECRET));
  });
});

/** Lo que manda el ERP a la tienda. */
function fromErp(type, data, { secret = SECRET, ts = 1800000000, event = 'ev-' + Math.random(), version = '1' } = {}) {
  const body = JSON.stringify({ type, data });
  const headers = { 'x-nvf-event-id': event, 'x-nvf-timestamp': String(ts), 'x-nvf-signature': sign(secret, String(ts), body), 'x-nvf-version': version };
  return { headers, body };
}

describe('Receiver', () => {
  const receiver = new Receiver(SECRET, { clock: () => 1800000000 });

  test('verifica firma, hora, versión y cuerpo', () => {
    const ok = fromErp('stock', { sku: 'A', qty: '5' });
    const n = receiver.verify(ok.headers, ok.body);
    assert.equal(n.type, 'stock');
    assert.equal(n.data.qty, '5');
    const reason = (r) => {
      try {
        receiver.verify(r.headers, r.body);
      } catch (e) {
        assert.ok(e instanceof InvalidNoticeError);
        return e.reason;
      }
      return 'aceptado';
    };
    assert.equal(reason(fromErp('stock', {}, { secret: 'otro' })), 'signature');
    assert.equal(reason(fromErp('stock', {}, { ts: 1800000000 - 301 })), 'timestamp');
    assert.equal(reason(fromErp('stock', {}, { ts: 1800000000 + 300 })), 'aceptado');
    assert.equal(reason(fromErp('stock', {}, { version: '2' })), 'version');
    assert.equal(reason({ headers: { ...ok.headers, 'x-nvf-signature': undefined }, body: ok.body }), 'signature');
    assert.equal(reason({ headers: ok.headers, body: ok.body + ' ' }), 'signature');
    const raw = '[1,2]';
    assert.equal(reason({ headers: { ...ok.headers, 'x-nvf-signature': sign(SECRET, '1800000000', raw) }, body: raw }), 'body');
    // Encabezados en cualquier mayúscula, también Headers de fetch
    const upper = Object.fromEntries(Object.entries(ok.headers).map(([k, v]) => [k.toUpperCase(), v]));
    assert.equal(receiver.verify(upper, Buffer.from(ok.body)).type, 'stock');
    assert.equal(receiver.verify(new Headers(ok.headers), ok.body).type, 'stock');
  });

  test('handle: 200, repetidos una vez, 401 y 500', async () => {
    const store = new MemoryStore();
    const seen = [];
    const apply = (n) => void seen.push(n.data.qty);
    const r = fromErp('stock', { qty: '1' }, { event: 'ev-1' });
    assert.equal(await receiver.handle(apply, { ...r, store }), 200);
    assert.equal(await receiver.handle(apply, { ...r, store }), 200);
    assert.deepEqual(seen, ['1']);
    assert.equal(await receiver.handle(apply, { ...fromErp('stock', {}, { secret: 'x' }), store }), 401);
    const orig = console.error;
    console.error = () => {};
    try {
      const failing = fromErp('stock', { qty: '2' }, { event: 'ev-2' });
      assert.equal(await receiver.handle(() => { throw new Error('base caída'); }, { ...failing, store }), 500);
      assert.equal(await receiver.handle(apply, { ...failing, store }), 200, 'un fallo no queda como aplicado');
    } finally {
      console.error = orig;
    }
  });

  test('fetchHandler: Request y Response estándar', async () => {
    const handler = receiver.fetchHandler(() => {}, new MemoryStore());
    const r = fromErp('price', { sku: 'A', price: '9' });
    const res = await handler(new Request('https://tienda.example/nvf/push', { method: 'POST', headers: r.headers, body: r.body }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal((await handler(new Request('https://tienda.example/nvf/push'))).status, 405);
    const bad = await handler(new Request('https://tienda.example/nvf/push', { method: 'POST', headers: { ...r.headers, 'x-nvf-timestamp': '1' }, body: r.body }));
    assert.equal(bad.status, 401);
  });
});

describe('de verdad, por HTTP', () => {
  let erp;
  let erpUrl;
  const received = [];
  const answers = [];
  before(async () => {
    erp = createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        received.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
        const a = answers.shift() ?? 200;
        if (a === 'slow') {
          setTimeout(() => res.end(), 500);
          return;
        }
        if (a === 302) {
          res.writeHead(302, { Location: 'https://otro.example/' }).end();
          return;
        }
        res.writeHead(a).end('{}');
      });
    });
    await new Promise((r) => erp.listen(0, '127.0.0.1', r));
    erpUrl = `http://127.0.0.1:${erp.address().port}/api/erp/public/v1/hooks/webstore/canal`;
  });
  after(() => erp.close());

  test('fetch: firma válida del lado del ERP', async () => {
    const client = new Client(erpUrl, SECRET, { sleep: async () => {} });
    await client.sendOrder({ id: '1001', total: '21.00' });
    const r = received.at(-1);
    assert.equal(r.path, '/api/erp/public/v1/hooks/webstore/canal');
    assert.ok(signatureMatches(SECRET, r.headers['x-nvf-timestamp'], r.body, r.headers['x-nvf-signature']));
    assert.equal(r.headers['content-type'], 'application/json');
  });

  test('fetch: tiempo agotado y redirección no seguida', async () => {
    const client = new Client(erpUrl, SECRET, { maxAttempts: 1, timeoutMs: 100 });
    answers.push('slow');
    const e = await client.ping().catch((x) => x);
    assert.ok(e instanceof UnavailableError && e.lastStatus === 0 && e.cause instanceof TransportError);
    answers.push(302);
    const r = await client.ping().catch((x) => x);
    assert.ok(r instanceof RejectedError && r.status === 302, 'una redirección no se sigue');
    const down = new Client('http://127.0.0.1:1/x', SECRET, { maxAttempts: 1 });
    assert.ok((await down.ping().catch((x) => x)) instanceof UnavailableError);
  });

  test('nodeHandler: con node:http y con un body crudo de Express', async () => {
    const receiver = new Receiver(SECRET);
    const seen = [];
    const shop = createServer(receiver.nodeHandler((n) => void seen.push(n.type), new MemoryStore()));
    await new Promise((r) => shop.listen(0, '127.0.0.1', r));
    const push = `http://127.0.0.1:${shop.address().port}/nvf/push`;
    const now = Math.floor(Date.now() / 1000);
    const r = fromErp('product', { sku: 'A' }, { ts: now });
    try {
      const res = await fetch(push, { method: 'POST', headers: r.headers, body: r.body });
      assert.equal(res.status, 200);
      assert.deepEqual(seen, ['product']);
      assert.equal((await fetch(push)).status, 405);
      const bad = await fetch(push, { method: 'POST', headers: { ...r.headers, 'x-nvf-signature': 'sha256=00' }, body: r.body });
      assert.equal(bad.status, 401);
    } finally {
      shop.close();
    }
    // Express con express.raw: req.body es un Buffer
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    await receiver.nodeHandler(() => {})({ method: 'POST', headers: r.headers, body: Buffer.from(r.body) }, res);
    assert.equal(res.statusCode, 200);
  });
});

test('Protocol: constantes', () => {
  assert.equal(Protocol.VERSION, '1');
  assert.equal(Protocol.TYPES.PING, 'ping');
  assert.ok(Object.isFrozen(Protocol.ORDER_STATUSES));
});
