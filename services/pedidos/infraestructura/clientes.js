// Adaptadores hacia otros servicios (llamadas síncronas de la saga U1).
// Cada llamada tiene un timeout acotado (táctica "acotar tiempos de ejecución").
const { llamar } = require('../../../shared/servicio');
const { env } = require('../../../shared/config');

const URL_CATALOGO = env('CATALOGO_URL', 'http://127.0.0.1:3002');
const URL_PAGOS = env('PAGOS_URL', 'http://127.0.0.1:3004');

module.exports = {
  catalogo: {
    reservarStock: (pedidoId, cafeteriaId, items) =>
      llamar(`${URL_CATALOGO}/internal/stock/reservas`, { metodo: 'POST', cuerpo: { pedidoId, cafeteriaId, items }, timeoutMs: 1000 }),
    liberarStock: (pedidoId) => llamar(`${URL_CATALOGO}/internal/stock/reservas/${pedidoId}`, { metodo: 'DELETE', timeoutMs: 2000 }),
  },
  pagos: {
    // Pagos responde de inmediato (la aprobación llega luego como evento). Su propio
    // timeout hacia la pasarela es de 3 s, por eso este es algo mayor.
    registrarPago: (datos) => llamar(`${URL_PAGOS}/internal/pagos`, { metodo: 'POST', cuerpo: datos, timeoutMs: 4500 }),
    reembolsar: (pedidoId) => llamar(`${URL_PAGOS}/internal/pagos/${pedidoId}/reembolso`, { metodo: 'POST', cuerpo: {}, timeoutMs: 4500 }),
  },
};
