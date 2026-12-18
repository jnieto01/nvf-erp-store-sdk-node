// La tienda de ejemplo: catálogo, pedidos y mensajes en un archivo JSON. Lo que manda el
// ERP llega firmado a /nvf/push; lo que hace el comprador sale firmado con Client.
// Es un ejemplo para leer y probar: no tiene usuarios, carrito ni protección CSRF.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client, Receiver, UnavailableError, RejectedError, InvalidNoticeError } from 'nvf-erp-store-sdk';

const empty = () => ({ products: {}, orders: {}, conversations: {}, applied: [], pending: [], log: [], next: 1 });

export class Store {
  /** clientOptions: los de Client (en los tests, un transport falso) */
  constructor({ webhookUrl, secret, dataFile, clientOptions = {} }) {
    this.webhookUrl = webhookUrl;
    this.client = new Client(webhookUrl, secret, clientOptions);
    this.receiver = new Receiver(secret);
    this.dataFile = dataFile;
    this.data = dataFile && existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, 'utf8')) : empty();
  }

  save() {
    if (!this.dataFile) return;
    mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const tmp = `${this.dataFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.dataFile);
  }

  log(text) {
    this.data.log.unshift({ at: new Date().toISOString(), text });
    this.data.log.length = Math.min(this.data.log.length, 30);
  }

  // Los avisos ya aplicados, por id de evento: un reintento del ERP no se aplica dos veces.
  get idempotency() {
    return {
      has: (id) => this.data.applied.includes(id),
      remember: (id) => {
        this.data.applied.push(id);
        this.data.applied = this.data.applied.slice(-1000);
        this.save();
      },
    };
  }

  /** Lo que manda el ERP: ficha, stock, precio, estado de un pedido o respuesta. */
  apply({ type, data }) {
    const p = this.data.products;
    const bySku = (sku) => (p[sku] ??= { sku, title: sku, active: false, stock: '0', price: '0' });
    switch (type) {
      case 'product': {
        const it = bySku(data.sku);
        const img = data.images?.[0];
        Object.assign(it, {
          externalId: data.externalId,
          variantId: data.externalVariantId || '',
          title: data.title,
          description: data.description ?? '',
          unit: data.unit,
          active: data.active !== false,
          // la ruta de la foto es del ERP (o del sandbox): se completa con su dirección
          image: img ? new URL(img.path, this.webhookUrl).href : '',
        });
        this.log(`Ficha de ${data.sku}${data.active === false ? ' (dada de baja)' : ''}`);
        break;
      }
      case 'stock':
        bySku(data.sku).stock = data.qty;
        this.log(`Stock de ${data.sku}: ${data.qty}`);
        break;
      case 'price':
        Object.assign(bySku(data.sku), { price: data.price, currency: data.currency });
        this.log(`Precio de ${data.sku}: ${data.price} ${data.currency ?? ''}`);
        break;
      case 'order': {
        const o = this.data.orders[data.externalId];
        if (!o) throw new Error(`pedido desconocido ${data.externalId}`); // 500: el ERP reintenta
        Object.assign(o, { status: data.status, number: data.number, invoice: data.invoice ?? o.invoice, tracking: data.tracking ?? o.tracking });
        if (data.payment === 'paid') o.payment = 'paid'; // el banco confirmó el Pago Móvil que informó la tienda
        this.log(`Pedido ${data.externalId}: ${data.status} (${data.number})`);
        break;
      }
      case 'message': {
        const c = (this.data.conversations[data.conversationExternalId] ??= []);
        c.push({ from: 'tienda', body: data.body, at: new Date().toISOString() });
        this.log(`Respuesta en ${data.conversationExternalId}`);
        break;
      }
      default:
        this.log(`Aviso ${type} sin usar`); // los tipos nuevos se ignoran con 200
    }
    this.save();
  }

  /** Un envío al ERP. Si no responde, queda pendiente para reenviar con el mismo id. */
  async send(what, fn) {
    try {
      await fn();
      this.log(`${what}: enviado`);
      return 'ok';
    } catch (e) {
      if (e instanceof UnavailableError) {
        this.data.pending.push({ what, eventId: e.eventId, body: e.body });
        this.log(`${what}: el ERP no respondió, queda pendiente`);
        return 'pending';
      }
      if (e instanceof RejectedError || e instanceof InvalidNoticeError) {
        this.log(`${what}: rechazado (${e.message}). Revisar la dirección y el secreto.`);
        return 'rejected';
      }
      throw e;
    } finally {
      this.save();
    }
  }

  /** ping() dice quién respondió: el sandbox de integraciones o NVF ERP. */
  async ping() {
    let mode;
    const r = await this.send('Prueba de conexión', async () => {
      mode = await this.client.ping();
    });
    if (r === 'ok') {
      this.data.mode = mode;
      this.log(mode === 'sandbox' ? 'Conectado al sandbox de NVF ERP (pruebas: nada llega a la empresa real)' : 'Conectado a NVF ERP');
      this.save();
    }
    return r;
  }

  buy(sku, qty = '1') {
    const it = this.data.products[sku];
    if (!it || !it.active) return Promise.resolve('missing');
    const id = `T-${String(this.data.next++).padStart(5, '0')}`;
    const total = (Number(it.price) * Number(qty)).toFixed(2);
    const order = {
      id,
      status: 'received',
      payment: 'pending',
      currency: it.currency,
      total,
      customer: { name: 'Cliente de prueba', email: 'cliente@example.test' },
      lines: [{ id: it.externalId, variantId: it.variantId, sku, title: it.title, qty, unitPrice: it.price }],
      updatedAt: new Date().toISOString(),
    };
    this.data.orders[id] = { id, sku, qty, total, currency: it.currency, status: 'received', payment: 'pending' };
    // el id del evento sale del pedido y su versión: un reintento repite el mismo
    return this.send(`Pedido ${id}`, () => this.client.sendOrder(order, `order-${id}-1`));
  }

  pay(id) {
    const o = this.data.orders[id];
    if (!o) return Promise.resolve('missing');
    o.payment = 'paid';
    const payment = { id: `pago-${id}`, orderId: id, status: 'approved', currency: o.currency, amount: o.total, at: new Date().toISOString() };
    return this.send(`Pago de ${id}`, () => this.client.sendPayment(payment, `payment-${id}`));
  }

  write(id, body) {
    const o = this.data.orders[id];
    if (!o || !body.trim()) return Promise.resolve('missing');
    const conv = `conv-${id}`;
    const c = (this.data.conversations[conv] ??= []);
    const msgId = `${conv}-${c.length + 1}`;
    c.push({ from: 'cliente', body, at: new Date().toISOString() });
    const message = { conversationId: conv, id: msgId, contactName: 'Cliente de prueba', orderId: id, body, at: new Date().toISOString() };
    return this.send(`Mensaje de ${id}`, () => this.client.sendMessage(message, `message-${msgId}`));
  }

  /** Los pendientes, con el mismo id y el mismo cuerpo. */
  async retry() {
    const pending = this.data.pending;
    this.data.pending = [];
    for (const p of pending) await this.send(p.what, () => this.client.resend(p.eventId, p.body));
  }
}
