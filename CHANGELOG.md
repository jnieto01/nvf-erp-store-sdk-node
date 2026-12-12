# Cambios

## 0.2.0

- `ping()` devuelve `'sandbox'` o `'erp'`, según quién respondió.
- Un transporte puede devolver `{ status, body }`; los que devuelven solo el código siguen funcionando.
- La guía del protocolo está en Integraciones › Tienda web propia.

## 0.1.0 (sin publicar)

- `Client`: pedidos, pagos y mensajes firmados (protocolo versión 1), con reintentos, id de evento por contenido, revisión de datos, `resend()` y `ping()`.
- `Receiver`: firma, hora y versión; descarta repetidos y devuelve el código HTTP. Handlers listos para Request/Response estándar y para `node:http` o Express.
- Tipos de TypeScript. Sin dependencias.
