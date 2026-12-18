# Cambios

## 0.3.0

- Pago Móvil (Venezuela): `sendPayment` acepta `mobile: { phone, reference }` y lo revisa antes de enviar (moneda VES, teléfono, referencia de 4 a 20 dígitos). El ERP verifica el pago en el banco antes de dar el pedido por pagado.
- Los avisos `order` del ERP pueden traer `payment: 'paid'` cuando el banco confirmó el pago.
- Tienda de ejemplo 0.3.0: trae la librería 0.3.0 y marca pagado el pedido cuando el ERP avisa `payment: 'paid'`.

## 0.2.0

- `ping()` devuelve `'sandbox'` o `'erp'`, según quién respondió.
- Un transporte puede devolver `{ status, body }`; los que devuelven solo el código siguen funcionando.
- La guía del protocolo está en Integraciones › Tienda web propia.

## 0.1.0 (sin publicar)

- `Client`: pedidos, pagos y mensajes firmados (protocolo versión 1), con reintentos, id de evento por contenido, revisión de datos, `resend()` y `ping()`.
- `Receiver`: firma, hora y versión; descarta repetidos y devuelve el código HTTP. Handlers listos para Request/Response estándar y para `node:http` o Express.
- Tipos de TypeScript. Sin dependencias.
