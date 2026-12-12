import { RejectedError, TransportError, UnavailableError } from './errors.js';
import { checkMessage, checkOrder, checkPayment, envelope } from './payload.js';
import { HEADER_EVENT, HEADER_SIGNATURE, HEADER_TIMESTAMP, HEADER_VERSION, MODES, SDK_VERSION, TYPES, VERSION } from './protocol.js';
import { checkEventId, eventIdOf, randomEventId, sign } from './signature.js';

/**
 * Envía a NVF ERP los pedidos, pagos y mensajes de la tienda, firmados con el secreto del
 * canal. Corre en el servidor: el secreto nunca va al navegador.
 *
 *     const nvf = new Client(process.env.NVF_WEBHOOK_URL, process.env.NVF_WEBHOOK_SECRET);
 *     await nvf.sendOrder({ id: '1001', total: '21.00', lines: [...] });
 *
 * Cada envío reintenta ante 408, 429, 5xx o falta de respuesta, firmando de nuevo con la
 * hora actual y repitiendo el mismo id de evento. Si se agotan los intentos lanza
 * UnavailableError (con eventId y body): guardarlos y reenviar después con resend().
 */
export class Client {
  #url;
  #secret;
  #transport;
  #maxAttempts;
  #timeoutMs;
  #sleep;
  #clock;

  /**
   * @param {string} webhookUrl «Dirección del webhook» del canal
   * @param {string} secret «Secreto» del canal
   * @param {object} [options]
   * @param {number} [options.maxAttempts=3] intentos por envío (1 = sin reintentos, para encolar afuera)
   * @param {number} [options.timeoutMs=15000]
   * @param {(url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<number>} [options.transport]
   * @param {(ms: number) => Promise<void>} [options.sleep]
   * @param {() => number} [options.clock] hora actual en segundos Unix
   */
  constructor(webhookUrl, secret, options = {}) {
    let url;
    try {
      url = new URL(webhookUrl);
    } catch {
      url = null;
    }
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.hostname === '' || url.username !== '' || url.password !== '') {
      throw new TypeError('La dirección del webhook debe ser http(s)://…');
    }
    if (typeof secret !== 'string' || secret === '') {
      throw new TypeError('Falta el secreto del canal');
    }
    const { maxAttempts = 3, timeoutMs = 15000, transport = fetchTransport, sleep = delay, clock = now } = options;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || !Number.isInteger(timeoutMs) || timeoutMs < 1) {
      throw new TypeError('maxAttempts y timeoutMs deben ser enteros de al menos 1');
    }
    this.#url = url.href;
    this.#secret = secret;
    this.#transport = transport;
    this.#maxAttempts = maxAttempts;
    this.#timeoutMs = timeoutMs;
    this.#sleep = sleep;
    this.#clock = clock;
  }

  /** Un pedido nuevo o un cambio de un pedido: siempre con el mismo "id". Devuelve el id de evento. */
  async sendOrder(order, eventId) {
    checkOrder(order);
    return this.send(TYPES.ORDER, order, eventId);
  }

  async sendPayment(payment, eventId) {
    checkPayment(payment);
    return this.send(TYPES.PAYMENT, payment, eventId);
  }

  async sendMessage(message, eventId) {
    checkMessage(message);
    return this.send(TYPES.MESSAGE, message, eventId);
  }

  /**
   * Prueba la conexión: el ERP responde 200 sin cambiar nada si la dirección, el secreto y
   * el reloj del servidor están bien. Un solo intento, con un id nuevo cada vez.
   */
  async ping() {
    const answer = await this.#deliver(randomEventId(), envelope(TYPES.PING, {}), 1);
    return modeOf(answer);
  }

  /**
   * Arma el sobre y lo envía. Sin eventId, el id sale del contenido: el mismo cambio enviado
   * dos veces lleva el mismo id y el ERP lo aplica una vez.
   */
  async send(type, data, eventId) {
    const body = envelope(type, data);
    const id = eventId ?? eventIdOf(type, body);
    await this.#deliver(id, body, this.#maxAttempts);
    return id;
  }

  /** Reenvía un aviso guardado tras un UnavailableError, con el mismo id y el mismo cuerpo. */
  async resend(eventId, body) {
    await this.#deliver(eventId, body, this.#maxAttempts);
  }

  /** El cuerpo exacto que send() enviaría, para guardarlo en una cola propia. */
  static body(type, data) {
    return envelope(type, data);
  }

  /** El secreto no aparece al imprimir o serializar el cliente. */
  toJSON() {
    return { webhookUrl: this.#url };
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return `Client { webhookUrl: '${this.#url}' }`;
  }

  async #deliver(eventId, body, maxAttempts) {
    checkEventId(eventId);
    let lastStatus = 0;
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const timestamp = String(this.#clock());
      const headers = {
        'Content-Type': 'application/json',
        [HEADER_EVENT]: eventId,
        [HEADER_TIMESTAMP]: timestamp,
        [HEADER_SIGNATURE]: sign(this.#secret, timestamp, body),
        [HEADER_VERSION]: VERSION,
        'User-Agent': `nvf-erp-store-sdk-node/${SDK_VERSION}`,
      };
      try {
        // un transporte propio puede devolver solo el código (como en 0.1) o { status, body }
        const res = await this.#transport(this.#url, headers, body, this.#timeoutMs);
        const status = typeof res === 'number' ? res : res.status;
        lastStatus = status;
        lastError = undefined;
        if (status >= 200 && status < 300) {
          return typeof res === 'number' ? '' : String(res.body ?? '');
        }
        if (!retryable(status)) {
          throw new RejectedError(status, eventId);
        }
      } catch (e) {
        if (!(e instanceof TransportError)) {
          throw e;
        }
        lastError = e;
      }
      if (attempt < maxAttempts) {
        await this.#sleep(2000 * attempt);
      }
    }
    throw new UnavailableError(eventId, body, maxAttempts, lastStatus, lastError);
  }
}

/** 'sandbox' si la respuesta lo dice ({"mode":"sandbox"}); si no, 'erp'. */
function modeOf(answer) {
  try {
    return JSON.parse(answer)?.mode === MODES.SANDBOX ? MODES.SANDBOX : MODES.ERP;
  } catch {
    return MODES.ERP;
  }
}

function retryable(status) {
  return status === 408 || status === 429 || status >= 500;
}

function now() {
  return Math.floor(Date.now() / 1000);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** El transporte por defecto: fetch de Node, sin seguir redirecciones. */
export async function fetchTransport(url, headers, body, timeoutMs) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new TransportError(`Sin respuesta de NVF ERP: ${e?.cause?.code ?? e?.name ?? 'error'}`, { cause: e });
  }
  // la respuesta es corta (vacía o {"mode":"sandbox"}): se leen hasta 4 KB
  const answer = await res.text().catch(() => '');
  return { status: res.status, body: answer.slice(0, 4096) };
}
