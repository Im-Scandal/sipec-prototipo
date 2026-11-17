// Código QR del pedido (C4): "<pedidoId>.<firma HMAC-SHA256>".
// Lo emite Pedidos al confirmar y lo valida Cocina en la entrega.
const crypto = require('crypto');
const { comun } = require('./config');

const firma = (pedidoId) => crypto.createHmac('sha256', comun().secretoQR).update(String(pedidoId)).digest('base64url').slice(0, 22);

function firmarQR(pedidoId) {
  return `${pedidoId}.${firma(pedidoId)}`;
}

function verificarQR(codigo) {
  const [pedidoId, f] = String(codigo || '').trim().split('.');
  if (!pedidoId || !f) return null;
  const esperada = Buffer.from(firma(pedidoId));
  const recibida = Buffer.from(f);
  if (esperada.length !== recibida.length || !crypto.timingSafeEqual(esperada, recibida)) return null;
  return pedidoId;
}

module.exports = { firmarQR, verificarQR };
