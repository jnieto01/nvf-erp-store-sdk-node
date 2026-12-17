// Constantes del protocolo de NVF ERP para tiendas web propias (versión 1).

export const VERSION = '1';

export const HEADER_EVENT = 'X-NVF-Event-Id';
export const HEADER_TIMESTAMP = 'X-NVF-Timestamp';
export const HEADER_SIGNATURE = 'X-NVF-Signature';
export const HEADER_VERSION = 'X-NVF-Version';

/** Segundos de diferencia aceptados entre la hora del aviso y la del que lo recibe. */
export const MAX_SKEW = 300;
/** Largo máximo del id de evento que acepta el ERP. */
export const MAX_EVENT_ID = 160;
/** Tamaño máximo de un aviso, en bytes. */
export const MAX_BODY = 1024 * 1024;

export const TYPES = Object.freeze({
  // Tienda → ERP
  ORDER: 'order',
  PAYMENT: 'payment',
  MESSAGE: 'message',
  /** Prueba de conexión: el ERP la acepta y no hace nada. */
  PING: 'ping',
  // ERP → tienda (además de order y message)
  PRODUCT: 'product',
  STOCK: 'stock',
  PRICE: 'price',
});

/** Estados de un pedido. */
export const ORDER_STATUSES = Object.freeze(['received', 'accepted', 'invoiced', 'shipped', 'delivered', 'cancelled', 'returned']);
/** Estado del cobro de un pedido. */
export const ORDER_PAYMENTS = Object.freeze(['pending', 'paid', 'refunded']);
/** Estados de un pago. */
export const PAYMENT_STATUSES = Object.freeze(['approved', 'pending', 'refunded', 'rejected']);

/** Versión de esta librería (va en el User-Agent). */
export const SDK_VERSION = '0.3.0';

/** Lo que devuelve ping(): el sandbox de integraciones lo dice en su respuesta; el ERP, no. */
export const MODES = Object.freeze({ SANDBOX: 'sandbox', ERP: 'erp' });
