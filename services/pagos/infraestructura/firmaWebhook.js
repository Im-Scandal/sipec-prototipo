// Verificación de la integridad del webhook (ESC-06, R-07).
// Firma: HMAC-SHA256 (RFC 2104) sobre
//   "<event_id>.<timestamp>.<transaction.id>.<transaction.reference>.<transaction.status>.<amount_in_cents>"
// con el secreto compartido de eventos. Además se rechazan los eventos con más de 5 min
// de antigüedad (detección de retraso / reenvío).
const crypto = require('crypto');

const VENTANA_S = 300;

function cadenaFirmada(evento) {
  const t = evento.data.transaction;
  return `${evento.event_id}.${evento.timestamp}.${t.id}.${t.reference}.${t.status}.${t.amount_in_cents}`;
}

function firmar(evento, secreto) {
  return crypto.createHmac('sha256', secreto).update(cadenaFirmada(evento)).digest('hex');
}

// Devuelve null si el evento es válido, o el motivo del rechazo.
function verificarWebhook(evento, secreto, ahoraS = Math.floor(Date.now() / 1000)) {
  if (!evento || !evento.event_id || !evento.timestamp || !evento.data || !evento.data.transaction || !evento.signature) return 'estructura inválida';
  const recibida = String(evento.signature.checksum || '');
  const esperada = firmar(evento, secreto);
  if (recibida.length !== esperada.length || !crypto.timingSafeEqual(Buffer.from(recibida), Buffer.from(esperada))) return 'firma inválida';
  if (Math.abs(ahoraS - Number(evento.timestamp)) > VENTANA_S) return 'evento fuera de la ventana de 5 minutos';
  return null;
}

module.exports = { verificarWebhook, firmar };
