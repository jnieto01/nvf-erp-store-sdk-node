# Tienda de ejemplo para NVF ERP

Una tienda mínima en Node.js, con su código a la vista, que muestra cómo conectar una tienda propia a NVF ERP con [`nvf-erp-store-sdk`](../../README.md). Sirve para probar la integración contra el **sandbox de integraciones** antes de tocar la empresa real.

- Recibe del ERP fichas, stock, precios, estados de pedidos y respuestas, en `/nvf/push`. Los verifica con la firma y no aplica dos veces el mismo aviso.
- Envía al ERP pedidos, pagos y mensajes firmados. Si el ERP no responde, quedan pendientes y se reenvían con el mismo id de evento.
- Guarda todo en `data/tienda.json`.

Es un ejemplo para leer y copiar. No tiene usuarios, carrito real ni protección CSRF: no usarla como tienda de verdad.

| Archivo | Qué hace |
|---|---|
| `store.js` | Lo que importa para integrar: aplicar lo que manda el ERP (`apply`) y enviarle pedidos, pagos y mensajes (`buy`, `pay`, `write`, `retry`). |
| `server.js` | Servidor `node:http`: la pantalla, los botones y `/nvf/push`. |
| `page.js` | La pantalla (HTML). |
| `tienda.test.js` | Pruebas con un ERP falso (`npm test`). |

## Requisitos

Node.js 22.12 o más nuevo. No tiene otras dependencias.

## Probarla con el sandbox

1. **Entrar al sandbox.** En la landing de NVF ERP, Integraciones › «Entrar al sandbox». Llega un enlace al correo; al abrirlo se ven la **dirección del webhook** y el **secreto**, que se muestra una sola vez.
2. **Configurar la tienda.** Copiar `.env.example` como `.env` y completar `NVF_WEBHOOK_URL` y `NVF_WEBHOOK_SECRET` con esos datos.
3. **Arrancarla:**

   ```sh
   npm install
   npm start        # http://127.0.0.1:4840
   ```

4. **«Probar conexión».** La tienda muestra «conectada al sandbox» (con la dirección y el secreto del canal real diría «conectada a NVF ERP»), y en el sandbox, «Avisos que recibió el ERP» muestra la prueba como aplicada.
5. **Darle al sandbox la dirección de la tienda.** En el sandbox, «Dirección de la tienda para recibir cambios» es la dirección pública de la tienda seguida de `/nvf/push`:
   - **En un servidor web** con https público, por ejemplo `https://staging.mitienda.com/nvf/push`. Si se ejecuta desde un servidor web, no requiere el túnel: el túnel es solo para correrla en la computadora (local).
   - **En la computadora:** el sandbox no puede llegar a `127.0.0.1`. Hace falta un túnel que dé una dirección https pública, por ejemplo `cloudflared tunnel --url http://127.0.0.1:4840` (o `ngrok http 4840`). Se carga la dirección que imprime, seguida de `/nvf/push`. Para enviar avisos al sandbox (pedidos, pagos, mensajes) no hace falta túnel: solo para recibir.
6. **Probar de punta a punta:**
   - Sandbox → «Enviar el catálogo»: aparecen los productos de ejemplo con foto, precio y stock.
   - Tienda → «Comprar»: en el sandbox, el pedido muestra el número que le daría el ERP y cómo une cada línea a un producto (por Id en el canal o por SKU).
   - Tienda → «Pagar»: el pedido pasa a pagado.
   - Sandbox → «Estado de un pedido» (facturado, enviado…): la tienda muestra el nuevo estado y la factura.
   - Tienda → un mensaje; sandbox → «Respuesta a un mensaje»: la respuesta aparece en el pedido.
   - Sandbox → «Reenviar» un envío: llega con el mismo id y la tienda no lo aplica dos veces.

## Pasar a producción

Solo cambian `NVF_WEBHOOK_URL` y `NVF_WEBHOOK_SECRET`: van los del canal de NVF ERP (Integraciones › Tienda web). En el ERP, la dirección de la tienda para recibir cambios se carga en el mismo canal. El código no cambia.

## Licencia

MIT
