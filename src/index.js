// NVF ERP: librería para conectar una tienda web propia (protocolo versión 1).
// Guía del protocolo: https://<landing>/<país>/downloads/store-integration
export { Client, fetchTransport } from './client.js';
export { Receiver, MemoryStore } from './receiver.js';
export { sign, signatureMatches, eventIdOf, randomEventId } from './signature.js';
export { InvalidNoticeError, NvfError, RejectedError, TransportError, UnavailableError } from './errors.js';
export * as Protocol from './protocol.js';
