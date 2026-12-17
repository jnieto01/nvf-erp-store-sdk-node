# NVF ERP · librería para tiendas en Node.js

Conecta una tienda web propia con [NVF ERP](https://nvfsolutions.com) usando el protocolo de «Tienda web propia», versión 1:

- **Envía** al ERP pedidos, pagos y mensajes firmados, con reintentos.
- **Recibe** del ERP la ficha, el stock y el precio de lo publicado, los cambios de los pedidos y las respuestas. Verifica cada aviso y descarta los repetidos.

No tiene dependencias ni paso de compilación. Requiere Node.js 22.12 o superior y se puede usar con `import` o con `require`. Trae tipos de TypeScript.

La guía completa del protocolo, con cada campo, está en la landing de NVF ERP: Integraciones › Tienda web propia. Ahí también está el sandbox de integraciones, para probar sin tocar datos reales.

## Instalar

Desde el `.tgz` de Descargas (verificar su SHA-256 antes):

```sh
npm install ./nvf-erp-store-sdk-0.2.0.tgz
```

## Enviar al ERP

La dirección del webhook y el secreto están en NVF ERP, en el canal «Tienda web propia», pestaña Conexión. El secreto va en una variable de entorno del servidor, nunca en el código ni en el navegador.

```js
import { Client, RejectedError, UnavailableError } from 'nvf-erp-store-sdk';

const nvf = new Client(process.env.NVF_WEBHOOK_URL, process.env.NVF_WEBHOOK_SECRET);

try {
  await nvf.sendOrder({
    id: '1001',                 // el id del pedido en la tienda, el mismo en cada cambio
    status: 'received',
    payment: 'paid',
    currency: 'USD',
    total: '21.00',             // montos como texto decimal
    customer: { name: 'Ana Pérez', email: 'ana@example.com' },
    lines: [{ id: '123', sku: 'YERBA-1KG', title: 'Yerba mate 1 kg', qty: '2', unitPrice: '10.50' }],
    updatedAt: new Date().toISOString(),
  });
} catch (e) {
  if (e instanceof UnavailableError) {
    // El ERP no respondió tras 3 intentos: guardar e.eventId y e.body y reenviarlo más tarde
    await miCola.guardar(e.eventId, e.body);   // después: await nvf.resend(eventId, body)
  } else if (e instanceof RejectedError) {
    // 401 secreto o reloj, 404 canal, 413 muy grande: reintentar no lo arregla
  } else {
    throw e;                                  // TypeError: datos inválidos, antes de enviar
  }
}
```

- `sendPayment({ id, orderId, status, currency, amount, fee, at })` y `sendMessage({ conversationId, id, body, ... })` funcionan igual.
- `await nvf.ping()` prueba la conexión sin cambiar nada en el ERP y devuelve `'sandbox'` si respondió el sandbox de integraciones o `'erp'` si respondió NVF ERP. Sirve para mostrar «Conectado al sandbox» y no confundir la prueba con la tienda real.
- El id de evento sale del contenido: el mismo pedido enviado dos veces lleva el mismo id y el ERP lo aplica una vez.
- Se reintenta ante 408, 429, 5xx o falta de respuesta, con esperas de 2 s y 4 s. Con `{ maxAttempts: 1 }` no hay reintentos, para encolar por fuera.
- Montos con decimales como texto (`'21.50'`). Un `21.5` de JavaScript se rechaza antes de enviar.

## Pago Móvil (Venezuela)

Si el cliente paga con Pago Móvil desde la app de su banco, la tienda informa el teléfono desde el que pagó y la referencia. El ERP busca ese pago en el banco de la empresa (Mercantil conectado en Medios de pago) y recién entonces da el pedido por pagado. La tienda nunca pide ni envía la clave del cliente.

```js
await nvf.sendPayment({
  id: 'pm-1001',
  orderId: '1001',
  status: 'approved',
  currency: 'VES',
  amount: '580.00',
  mobile: { phone: '0414-123.45.67', reference: '123456' },  // la referencia entera o sus últimos dígitos
});
```

- El pedido queda «pendiente» hasta que el banco confirma el pago. Si el banco no lo muestra en 30 minutos, en Ventas › Pagos aparece «Sin confirmar».
- Una referencia confirma un solo pago, en la tienda o en una caja. Si la misma referencia se repite para otro pedido, ese pedido no se da por pagado.
- Cuando el banco lo confirma, el ERP avisa a la tienda con un `order` que trae `payment: 'paid'`.

## Recibir del ERP

En el canal, «Dirección de la tienda para recibir cambios» es la URL de la tienda que recibe los avisos.

Next.js (route handler), Hono, Bun, Deno o Cloudflare Workers:

```js
import { Receiver } from 'nvf-erp-store-sdk';

const receiver = new Receiver(process.env.NVF_WEBHOOK_SECRET);

export const POST = receiver.fetchHandler(async (notice) => {
  switch (notice.type) {
    case 'stock':   await db.stock.set(notice.data.sku, notice.data.qty); break;
    case 'price':   await db.price.set(notice.data.sku, notice.data.price); break;
    case 'product': await db.product.upsert(notice.data); break;  // active: false = fuera del canal
    case 'order':   await db.order.status(notice.data.externalId, notice.data.status, notice.data.payment); break;  // payment: 'paid' = el banco confirmó el Pago Móvil
    case 'message': await email.reply(notice.data.conversationExternalId, notice.data.body); break;
  }
}, miTablaDeEventos);
```

Express o `node:http`. Express tiene que entregar el cuerpo crudo, porque la firma es de esos bytes:

```js
app.post('/nvf/push', express.raw({ type: '*/*' }), receiver.nodeHandler(aplicar, miTablaDeEventos));
```

El handler responde con estos códigos:

| Código | Cuándo | Qué hace el ERP |
|---|---|---|
| 200 | aplicado, o repetido | lo da por entregado |
| 401 | firma, hora (±5 min) o versión inválidas | no reintenta |
| 405 | no es un POST | no reintenta |
| 500 | falló `aplicar` | reintenta más tarde |

`miTablaDeEventos` es cualquier objeto con `has(eventId)` y `remember(eventId)`, por ejemplo una tabla con el id como clave única. `MemoryStore` sirve solo para pruebas o un único proceso.

## Desarrollo

```sh
npm test       # node:test, sin dependencias
npm run dist   # dist/nvf-erp-store-sdk-<versión>.tgz y su SHA256SUMS
```

## Licencia

MIT.
