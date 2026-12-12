import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MAX_EVENT_ID } from './protocol.js';

const PREFIX = 'sha256=';

/**
 * La firma del protocolo: "sha256=" + HMAC-SHA256 en hexadecimal, con el secreto del canal,
 * de timestamp + "." + cuerpo. Es la misma en los dos sentidos.
 *
 * @param {string} secret
 * @param {string} timestamp segundos Unix, como texto
 * @param {string|Uint8Array} body los bytes exactos que viajan
 */
export function sign(secret, timestamp, body) {
  return PREFIX + createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
}

/** Compara en tiempo constante. */
export function signatureMatches(secret, timestamp, body, signature) {
  const want = Buffer.from(sign(secret, timestamp, body));
  const got = Buffer.from(String(signature ?? ''));
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * Un id de evento que sale del contenido: el mismo aviso da siempre el mismo id, también
 * después de reiniciar el servidor, y un cambio del pedido da otro. Igual que la librería
 * de PHP: el mismo cuerpo da el mismo id en las dos.
 */
export function eventIdOf(type, body) {
  return 'ev_' + createHash('sha256').update(`${type}\n`).update(body).digest('hex');
}

/** Un id al azar, para quien prefiere guardar el suyo junto al aviso. */
export function randomEventId() {
  return 'ev_' + randomBytes(16).toString('hex');
}

/** Va en un encabezado: solo caracteres visibles, sin espacios, hasta 160. */
export function checkEventId(id) {
  if (typeof id !== 'string' || id === '' || id.length > MAX_EVENT_ID || !/^[\x21-\x7E]+$/.test(id)) {
    throw new TypeError('Id de evento inválido: de 1 a 160 caracteres visibles, sin espacios');
  }
}
