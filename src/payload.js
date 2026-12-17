import { MAX_BODY, ORDER_PAYMENTS, ORDER_STATUSES, PAYMENT_STATUSES } from './protocol.js';

/**
 * El sobre {"type","data"} como lo espera el ERP. Los montos van como texto decimal
 * ("21.00"): un número con decimales pierde precisión y se rechaza antes de enviar.
 *
 * @param {string} type
 * @param {Record<string, unknown>} data
 */
export function envelope(type, data) {
  if (typeof type !== 'string' || type === '') {
    throw new TypeError('Falta el tipo del aviso');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('data debe ser un objeto');
  }
  const body = JSON.stringify({ type, data });
  if (Buffer.byteLength(body) > MAX_BODY) {
    throw new RangeError('El aviso supera 1 MB');
  }
  return body;
}

export function checkOrder(o) {
  object(o, 'order');
  text(o, 'id', 80, true);
  oneOf(o, 'status', ORDER_STATUSES);
  oneOf(o, 'payment', ORDER_PAYMENTS);
  currency(o);
  amount(o, 'total');
  if (o.customer != null && (typeof o.customer !== 'object' || Array.isArray(o.customer))) {
    throw new TypeError('order.customer debe ser un objeto');
  }
  const lines = o.lines ?? [];
  if (!Array.isArray(lines) || lines.length > 500) {
    throw new TypeError('order.lines debe ser una lista de hasta 500 líneas');
  }
  lines.forEach((line, i) => {
    if (line === null || typeof line !== 'object' || Array.isArray(line)) {
      throw new TypeError(`order.lines[${i}] debe ser un objeto`);
    }
    amount(line, 'qty', `order.lines[${i}].`);
    amount(line, 'unitPrice', `order.lines[${i}].`);
  });
}

export function checkPayment(p) {
  object(p, 'payment');
  text(p, 'id', 160, true);
  if (p.status == null) {
    throw new TypeError('payment.status es obligatorio');
  }
  oneOf(p, 'status', PAYMENT_STATUSES);
  currency(p);
  amount(p, 'amount');
  amount(p, 'fee');
  if (p.mobile != null) {
    checkMobile(p);
  }
}

// Pago Móvil (Venezuela): el teléfono desde el que pagó el cliente y la referencia del banco;
// el ERP lo busca en el banco antes de darlo por pagado. Nunca la clave del cliente.
function checkMobile(p) {
  const m = p.mobile;
  if (typeof m !== 'object' || Array.isArray(m)) {
    throw new TypeError('payment.mobile debe ser un objeto con phone y reference');
  }
  if (p.currency != null && String(p.currency).toUpperCase() !== 'VES') {
    throw new TypeError('payment.mobile: el Pago Móvil se cobra en VES');
  }
  const phone = typeof m.phone === 'string' ? m.phone.replace(/\D/g, '') : '';
  if (phone.length < 10 || phone.length > 13) {
    throw new TypeError('payment.mobile.phone: el teléfono del pagador, como "0414-123.45.67"');
  }
  const ref = typeof m.reference === 'string' ? m.reference.replace(/\D/g, '') : '';
  if (ref.length < 4 || ref.length > 20) {
    throw new TypeError('payment.mobile.reference: la referencia del banco, de 4 a 20 dígitos');
  }
}

export function checkMessage(m) {
  object(m, 'message');
  text(m, 'conversationId', 120, true);
  text(m, 'id', 160, true);
  text(m, 'body', 0, true);
}

function object(v, what) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) {
    throw new TypeError(`${what} debe ser un objeto`);
  }
}

function text(a, key, max, required) {
  const v = a[key];
  if (v == null && !required) {
    return;
  }
  if (typeof v !== 'string' || v.trim() === '' || (max > 0 && v.trim().length > max)) {
    throw new TypeError(`${key} es obligatorio: un texto${max > 0 ? ` de hasta ${max} caracteres` : ''}`);
  }
}

function oneOf(a, key, allowed) {
  if (a[key] != null && !allowed.includes(a[key])) {
    throw new TypeError(`${key} debe ser uno de: ${allowed.join(', ')}`);
  }
}

function currency(a) {
  if (a.currency != null && (typeof a.currency !== 'string' || !/^[A-Za-z]{3}$/.test(a.currency))) {
    throw new TypeError('currency debe ser un código ISO de 3 letras');
  }
}

function amount(a, key, path = '') {
  const v = a[key];
  if (v == null) {
    return;
  }
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) {
      throw new TypeError(`${path}${key}: usar un texto decimal ("21.00"), no un número con decimales`);
    }
    return;
  }
  if (typeof v !== 'string' || !/^-?\d+(\.\d+)?$/.test(v)) {
    throw new TypeError(`${path}${key} debe ser un número decimal con punto, como "21.00"`);
  }
}
