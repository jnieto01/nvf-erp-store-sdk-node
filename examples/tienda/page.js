// La única pantalla de la tienda: catálogo, pedidos, mensajes y lo último que pasó.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const status = { received: 'recibido', accepted: 'aceptado', invoiced: 'facturado', shipped: 'enviado', delivered: 'entregado', cancelled: 'cancelado' };

export function page(d) {
  const products = Object.values(d.products);
  const orders = Object.values(d.orders).reverse();
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tienda de ejemplo · NVF ERP</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f4f6f5;color:#14211b}
header{background:#0f1f18;color:#fff;padding:16px 20px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
main{max-width:1100px;margin:auto;padding:20px;display:grid;gap:20px}
section{background:#fff;border-radius:14px;padding:18px;box-shadow:0 1px 3px #0001}
h1{font-size:18px;margin:0}h2{font-size:16px;margin:0 0 12px}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}
.card{border:1px solid #e3e8e5;border-radius:12px;padding:12px}.card img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;background:#eef}
.off{opacity:.5}.muted{color:#5b6b63;font-size:13px}
button{background:#1f7a4d;color:#fff;border:0;border-radius:8px;padding:8px 12px;font-weight:600;cursor:pointer}
button.alt{background:#fff;color:#14211b;border:1px solid #cfd8d3}
input{border:1px solid #cfd8d3;border-radius:8px;padding:7px 9px;font:inherit;min-width:0}
form{display:inline-flex;gap:6px;margin:0}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px 6px;border-top:1px solid #eef1ef;vertical-align:top}
.wrap{overflow-x:auto}.msg{margin:4px 0}.msg b{font-weight:600}
</style></head><body>
<header><h1>Tienda de ejemplo${d.mode ? ` <small style="font-weight:400;font-size:13px;opacity:.8">· ${d.mode === 'sandbox' ? 'conectada al sandbox' : 'conectada a NVF ERP'}</small>` : ''}</h1><form method="post" action="/probar"><button class="alt">Probar conexión</button></form></header>
<main>
${d.pending.length ? `<section><h2>Pendientes de enviar (${d.pending.length})</h2><p class="muted">El ERP no respondió. Se reenvían con el mismo id de evento, así no se cargan dos veces.</p><form method="post" action="/reenviar"><button>Reenviar ahora</button></form></section>` : ''}
<section><h2>Catálogo</h2>
${products.length ? `<div class="grid">${products.map((p) => `<div class="card${p.active ? '' : ' off'}">
${p.image ? `<img src="${esc(p.image)}" alt="">` : ''}
<div><b>${esc(p.title)}</b></div><div class="muted">${esc(p.sku)} · stock ${esc(p.stock)}</div>
<div>${esc(p.price)} ${esc(p.currency)}</div>
${p.active ? `<form method="post" action="/comprar"><input type="hidden" name="sku" value="${esc(p.sku)}"><input name="qty" value="1" size="3" inputmode="decimal" aria-label="Cantidad"><button>Comprar</button></form>` : '<div class="muted">No publicado</div>'}
</div>`).join('')}</div>` : '<p class="muted">Vacío. Desde el sandbox: «Enviar el catálogo».</p>'}
</section>
<section><h2>Pedidos</h2>
${orders.length ? `<div class="wrap"><table><tr><th>Pedido</th><th>Estado en el ERP</th><th>Pago</th><th>Mensajes</th></tr>
${orders.map((o) => `<tr><td><b>${esc(o.id)}</b><div class="muted">${esc(o.sku)} × ${esc(o.qty)} · ${esc(o.total)} ${esc(o.currency)}</div></td>
<td>${esc(status[o.status] ?? o.status)}${o.number ? `<div class="muted">${esc(o.number)}${o.invoice ? ` · factura ${esc(o.invoice)}` : ''}${o.tracking ? ` · ${esc(o.tracking)}` : ''}</div>` : ''}</td>
<td>${o.payment === 'paid' ? 'pagado' : `<form method="post" action="/pagar"><input type="hidden" name="id" value="${esc(o.id)}"><button class="alt">Pagar</button></form>`}</td>
<td>${(d.conversations[`conv-${o.id}`] ?? []).map((m) => `<div class="msg"><b>${m.from === 'tienda' ? 'Tienda' : 'Cliente'}:</b> ${esc(m.body)}</div>`).join('')}
<form method="post" action="/mensaje"><input type="hidden" name="id" value="${esc(o.id)}"><input name="body" placeholder="Escribir a la tienda" maxlength="500" aria-label="Mensaje"><button class="alt">Enviar</button></form></td></tr>`).join('')}
</table></div>` : '<p class="muted">Sin pedidos todavía.</p>'}
</section>
<section><h2>Últimos movimientos</h2>${d.log.length ? d.log.map((l) => `<div class="msg"><span class="muted">${esc(l.at.slice(11, 19))}</span> ${esc(l.text)}</div>`).join('') : '<p class="muted">Nada todavía.</p>'}</section>
</main></body></html>`;
}
