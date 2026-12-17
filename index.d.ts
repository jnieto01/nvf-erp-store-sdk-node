// Tipos de nvf-erp-store-sdk (protocolo de tiendas de NVF ERP, versión 1).
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Un monto o cantidad: texto decimal con punto ("21.00") o un entero. */
export type Decimal = string | number;

export interface Customer {
  name?: string;
  docType?: string;
  doc?: string;
  email?: string;
  phone?: string;
  address?: string;
}

export interface Shipping {
  method?: string;
  tracking?: string;
  status?: string;
  address?: string;
  pickup?: boolean;
}

export interface OrderLine {
  /** El «Id en el canal» de la publicación. */
  id?: string;
  variantId?: string;
  sku?: string;
  title?: string;
  qty: Decimal;
  unitPrice: Decimal;
}

export type OrderStatus = 'received' | 'accepted' | 'invoiced' | 'shipped' | 'delivered' | 'cancelled' | 'returned';
export type OrderPayment = 'pending' | 'paid' | 'refunded';
export type PaymentStatus = 'approved' | 'pending' | 'refunded' | 'rejected';

export interface Order {
  /** El id del pedido en la tienda: siempre el mismo para los cambios del pedido. */
  id: string;
  status?: OrderStatus;
  payment?: OrderPayment;
  currency?: string;
  total?: Decimal;
  customer?: Customer;
  shipping?: Shipping;
  lines?: OrderLine[];
  /** ISO 8601: un aviso más viejo que el último aplicado se ignora. */
  updatedAt?: string;
  notes?: string;
  [extra: string]: unknown;
}

export interface Payment {
  id: string;
  orderId?: string;
  status: PaymentStatus;
  currency?: string;
  amount?: Decimal;
  fee?: Decimal;
  at?: string;
  /** Pago Móvil (Venezuela): el ERP lo busca en el banco antes de dar el pedido por pagado. */
  mobile?: MobilePayment;
  [extra: string]: unknown;
}

/** Lo que el cliente informa de su Pago Móvil. Nunca su clave. */
export interface MobilePayment {
  /** el teléfono desde el que pagó: "0414-123.45.67" */
  phone: string;
  /** la referencia del banco (entera o sus últimos dígitos, de 4 a 20) */
  reference: string;
}

export interface Message {
  conversationId: string;
  id: string;
  body: string;
  contactName?: string;
  contactHandle?: string;
  subject?: string;
  orderId?: string;
  at?: string;
  [extra: string]: unknown;
}

/** Devuelve el código HTTP o, para que ping() sepa el modo, el código y el cuerpo de la respuesta. */
export type Transport = (url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<number | { status: number; body?: string }>;

/** 'sandbox': respondió el sandbox de integraciones; 'erp': NVF ERP. */
export type Mode = 'sandbox' | 'erp';

export interface ClientOptions {
  /** Intentos por envío (1 = sin reintentos, para encolar afuera). Por defecto 3. */
  maxAttempts?: number;
  /** Por defecto 15000. */
  timeoutMs?: number;
  transport?: Transport;
  sleep?: (ms: number) => Promise<void>;
  /** Hora actual en segundos Unix. */
  clock?: () => number;
}

export declare class Client {
  constructor(webhookUrl: string, secret: string, options?: ClientOptions);
  /** Devuelve el id de evento enviado. */
  sendOrder(order: Order, eventId?: string): Promise<string>;
  sendPayment(payment: Payment, eventId?: string): Promise<string>;
  sendMessage(message: Message, eventId?: string): Promise<string>;
  /** Prueba la conexión sin cambiar nada en el ERP. Dice si respondió el sandbox o el ERP. */
  ping(): Promise<Mode>;
  send(type: string, data: Record<string, unknown>, eventId?: string): Promise<string>;
  resend(eventId: string, body: string): Promise<void>;
  static body(type: string, data: Record<string, unknown>): string;
}

export declare const fetchTransport: Transport;

export interface Notice<T = Record<string, any>> {
  readonly type: 'product' | 'stock' | 'price' | 'order' | 'message' | (string & {});
  readonly data: T;
  readonly eventId: string;
  readonly timestamp: number;
}

export interface IdempotencyStore {
  has(eventId: string): boolean | Promise<boolean>;
  remember(eventId: string): void | Promise<void>;
}

export type HeadersLike = Headers | Record<string, string | string[] | undefined>;
export type Apply = (notice: Notice) => void | Promise<void>;

export declare class Receiver {
  constructor(secret: string, options?: { clock?: () => number });
  /** @throws InvalidNoticeError */
  verify(headers: HeadersLike, body: string | Uint8Array): Notice;
  /** 200, 401 o 500: el código HTTP que hay que responder. */
  handle(apply: Apply, request: { headers: HeadersLike; body: string | Uint8Array; store?: IdempotencyStore }): Promise<number>;
  fetchHandler(apply: Apply, store?: IdempotencyStore): (request: Request) => Promise<Response>;
  nodeHandler(apply: Apply, store?: IdempotencyStore): (req: IncomingMessage & { body?: unknown }, res: ServerResponse) => Promise<void>;
}

export declare class MemoryStore implements IdempotencyStore {
  has(eventId: string): boolean;
  remember(eventId: string): void;
}

export declare function sign(secret: string, timestamp: string, body: string | Uint8Array): string;
export declare function signatureMatches(secret: string, timestamp: string, body: string | Uint8Array, signature: string): boolean;
export declare function eventIdOf(type: string, body: string): string;
export declare function randomEventId(): string;

export declare class NvfError extends Error {}
export declare class RejectedError extends NvfError {
  readonly status: number;
  readonly eventId: string;
}
export declare class UnavailableError extends NvfError {
  readonly eventId: string;
  /** El cuerpo exacto, para reenviarlo con resend(). */
  readonly body: string;
  readonly attempts: number;
  /** 0 si no hubo respuesta. */
  readonly lastStatus: number;
}
export declare class InvalidNoticeError extends NvfError {
  readonly reason: 'signature' | 'timestamp' | 'version' | 'body';
}
export declare class TransportError extends NvfError {}

export declare namespace Protocol {
  const VERSION: '1';
  const HEADER_EVENT: 'X-NVF-Event-Id';
  const HEADER_TIMESTAMP: 'X-NVF-Timestamp';
  const HEADER_SIGNATURE: 'X-NVF-Signature';
  const HEADER_VERSION: 'X-NVF-Version';
  const MAX_SKEW: 300;
  const MAX_EVENT_ID: 160;
  const MAX_BODY: number;
  const TYPES: {
    readonly ORDER: 'order';
    readonly PAYMENT: 'payment';
    readonly MESSAGE: 'message';
    readonly PING: 'ping';
    readonly PRODUCT: 'product';
    readonly STOCK: 'stock';
    readonly PRICE: 'price';
  };
  const ORDER_STATUSES: readonly OrderStatus[];
  const ORDER_PAYMENTS: readonly OrderPayment[];
  const PAYMENT_STATUSES: readonly PaymentStatus[];
  const SDK_VERSION: string;
  const MODES: { readonly SANDBOX: 'sandbox'; readonly ERP: 'erp' };
}
