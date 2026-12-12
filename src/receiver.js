import { InvalidNoticeError } from './errors.js';
import { HEADER_EVENT, HEADER_SIGNATURE, HEADER_TIMESTAMP, HEADER_VERSION, MAX_BODY, MAX_SKEW, VERSION } from './protocol.js';
import { signatureMatches } from './signature.js';

/**
 * @typedef {object} Notice
 * @property {string} type product, stock, price, order o message
 * @property {Record<string, any>} data
 * @property {string} eventId
 * @property {number} timestamp
 */

/**
 * @typedef {object} IdempotencyStore los avisos ya aplicados (una tabla con el id como clave única)
 * @property {(eventId: string) => boolean|Promise<boolean>} has
 * @property {(eventId: string) => void|Promise<void>} remember
 */

/**
 * Recibe lo que manda NVF ERP a la dirección de la tienda («Dirección de la tienda para
 * recibir cambios»): ficha, stock y precio de lo publicado, cambios del pedido y respuestas.
 */
export class Receiver {
  #secret;
  #clock;

  /**
   * @param {string} secret «Secreto» del canal
   * @param {object} [options]
   * @param {() => number} [options.clock] hora actual en segundos Unix
   */
  constructor(secret, options = {}) {
    if (typeof secret !== 'string' || secret === '') {
      throw new TypeError('Falta el secreto del canal');
    }
    this.#secret = secret;
    this.#clock = options.clock ?? (() => Math.floor(Date.now() / 1000));
  }

  /**
   * Verifica un aviso. body son los bytes tal como llegaron: la firma es de esos bytes, no
   * de un JSON vuelto a armar.
   *
   * @param {Headers|Record<string, string|string[]|undefined>} headers en cualquier mayúscula o minúscula
   * @param {string|Uint8Array} body
   * @returns {Notice}
   */
  verify(headers, body) {
    const h = header(headers);
    const version = h(HEADER_VERSION);
    if (version !== '' && version !== VERSION) {
      throw new InvalidNoticeError('version');
    }
    const timestamp = h(HEADER_TIMESTAMP);
    if (!/^\d{1,12}$/.test(timestamp) || Math.abs(this.#clock() - Number(timestamp)) > MAX_SKEW) {
      throw new InvalidNoticeError('timestamp');
    }
    const raw = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body ?? []);
    if (raw.length > MAX_BODY || !signatureMatches(this.#secret, timestamp, raw, h(HEADER_SIGNATURE))) {
      throw new InvalidNoticeError('signature');
    }
    const eventId = h(HEADER_EVENT);
    let env;
    try {
      env = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new InvalidNoticeError('body');
    }
    if (eventId === '' || !isObject(env) || typeof env.type !== 'string' || env.type === '' || !isObject(env.data)) {
      throw new InvalidNoticeError('body');
    }
    return Object.freeze({ type: env.type, data: env.data, eventId, timestamp: Number(timestamp) });
  }

  /**
   * Verifica, descarta los repetidos y aplica. Devuelve el código HTTP que hay que responder:
   * 200 aplicado (o ya aplicado antes), 401 no viene del ERP, 500 falló apply (el ERP lo
   * vuelve a enviar más tarde).
   *
   * @param {(notice: Notice) => void|Promise<void>} apply
   * @param {{ headers: Headers|Record<string, any>, body: string|Uint8Array, store?: IdempotencyStore }} request
   * @returns {Promise<number>}
   */
  async handle(apply, { headers, body, store }) {
    let notice;
    try {
      notice = this.verify(headers, body);
    } catch (e) {
      if (e instanceof InvalidNoticeError) {
        return 401;
      }
      throw e;
    }
    if (store && (await store.has(notice.eventId))) {
      return 200;
    }
    try {
      await apply(notice);
    } catch (e) {
      console.error('nvf-erp-store-sdk:', e instanceof Error ? e.message : e);
      return 500;
    }
    await store?.remember(notice.eventId);
    return 200;
  }

  /**
   * Para Next.js (route handlers), Hono, Bun, Deno o Cloudflare Workers:
   *
   *     export const POST = receiver.fetchHandler(async (n) => { ... }, store);
   *
   * @returns {(request: Request) => Promise<Response>}
   */
  fetchHandler(apply, store) {
    return async (request) => {
      if (request.method !== 'POST') {
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      }
      const length = Number(request.headers.get('content-length') ?? 0);
      if (length > MAX_BODY) {
        return new Response(null, { status: 413 });
      }
      const body = new Uint8Array(await request.arrayBuffer());
      const status = await this.handle(apply, { headers: request.headers, body, store });
      return Response.json({ ok: status === 200 }, { status });
    };
  }

  /**
   * Para node:http y Express. Con Express, la ruta tiene que recibir el cuerpo crudo:
   *
   *     app.post('/nvf/push', express.raw({ type: '*\/*' }), receiver.nodeHandler(apply, store));
   *
   * @returns {(req: import('node:http').IncomingMessage & { body?: unknown }, res: import('node:http').ServerResponse) => Promise<void>}
   */
  nodeHandler(apply, store) {
    return async (req, res) => {
      const reply = (status) => {
        res.statusCode = status;
        if (status === 405) {
          res.setHeader('Allow', 'POST');
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: status === 200 }));
      };
      if (req.method !== 'POST') {
        return reply(405);
      }
      let body;
      if (typeof req.body === 'string' || req.body instanceof Uint8Array) {
        body = req.body;
      } else if (req.body !== undefined && req.readableEnded) {
        // Un body ya convertido en objeto (express.json): la firma no se puede comprobar
        console.error('nvf-erp-store-sdk: la ruta necesita el cuerpo crudo (express.raw), no express.json');
        return reply(500);
      } else {
        try {
          body = await readBody(req);
        } catch {
          return reply(413);
        }
      }
      reply(await this.handle(apply, { headers: req.headers, body, store }));
    };
  }

  toJSON() {
    return {};
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return 'Receiver {}';
  }
}

/** Los avisos ya aplicados, en memoria: solo para pruebas o un único proceso. */
export class MemoryStore {
  #ids = new Set();
  has(eventId) {
    return this.#ids.has(eventId);
  }
  remember(eventId) {
    this.#ids.add(eventId);
  }
}

function header(headers) {
  if (headers && typeof headers.get === 'function') {
    return (name) => (headers.get(name) ?? '').trim();
  }
  const lower = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    lower[k.toLowerCase()] = Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');
  }
  return (name) => (lower[name.toLowerCase()] ?? '').trim();
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        req.destroy();
        reject(new RangeError('too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
