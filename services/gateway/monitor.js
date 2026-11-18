// Monitoreo y alertas (Fase 1 del cierre del prototipo).
// Reúne, para el administrador, el estado de las instancias (DD-10) y del circuit breaker
// de la pasarela (DD-09), y arma una línea de tiempo de alertas en español a partir de:
//   - el historial del registro de instancias (REGISTRADA, RETIRADA, NO_SANA, SANA, REINTEGRADA);
//   - el historial de transiciones del circuito (CIRCUITO_ABIERTO, _SEMIABIERTO, _CERRADO).
// Nivel de cada alerta: crítica | aviso | info.
const NIVELES = {
  RETIRADA: 'critica',
  NO_SANA: 'critica',
  CIRCUITO_ABIERTO: 'critica',
  CIRCUITO_SEMIABIERTO: 'aviso',
  REINTEGRADA: 'info',
  SANA: 'info',
  CIRCUITO_CERRADO: 'info',
  REGISTRADA: 'info',
};

const segundos = (ms) => Math.round(ms / 1000);

// Mensaje claro en español para cada tipo de evento.
function mensaje(e) {
  switch (e.tipo) {
    case 'REGISTRADA':
      return `${e.instancia} se registró en el balanceo`;
    case 'RETIRADA':
      return `${e.instancia} retirada del balanceo: ${e.motivo || '3 latidos perdidos'}`;
    case 'NO_SANA':
      return `${e.instancia} no responde al chequeo de salud (${e.motivo || 'sin conexión'})`;
    case 'SANA':
      return `${e.instancia} volvió a responder al chequeo de salud`;
    case 'REINTEGRADA':
      return `${e.instancia} reintegrada al balanceo${e.fueraDeServicioMs != null ? ` tras ${segundos(e.fueraDeServicioMs)} s fuera de servicio` : ''}`;
    case 'CIRCUITO_ABIERTO':
      return 'Circuito de la pasarela ABIERTO: los pagos se derivan a caja';
    case 'CIRCUITO_SEMIABIERTO':
      return 'Circuito de la pasarela SEMIABIERTO: se prueba una llamada';
    case 'CIRCUITO_CERRADO':
      return `Circuito de la pasarela CERRADO: la pasarela responde de nuevo${e.abiertoMs != null ? ` (estuvo abierto ${segundos(e.abiertoMs)} s)` : ''}`;
    default:
      return e.tipo;
  }
}

function aAlerta(e, servicio) {
  return {
    t: e.t,
    nivel: NIVELES[e.tipo] || 'info',
    tipo: e.tipo,
    servicio: e.servicio || servicio,
    instancia: e.instancia || null,
    detalle: mensaje(e),
  };
}

// Combina los dos historiales en una sola lista ordenada de la más reciente a la más antigua.
function construirAlertas(eventosInstancias, circuito) {
  const deInstancias = eventosInstancias.map((e) => aAlerta(e));
  const deCircuito = (circuito.historial || []).map((e) => aAlerta(e, 'pagos'));
  return [...deInstancias, ...deCircuito].sort((a, b) => new Date(b.t) - new Date(a.t));
}

// Circuito vacío por defecto cuando Pagos aún no responde (arranque o caída del servicio).
const CIRCUITO_DESCONOCIDO = { estado: 'DESCONOCIDO', historial: [], estadisticas: {}, abiertoHaceMs: null };

async function construirMonitor({ registro, auditoria, circuitoPasarela }) {
  let circuito = CIRCUITO_DESCONOCIDO;
  try {
    circuito = await circuitoPasarela();
  } catch {
    // Pagos no disponible: se muestra el circuito como desconocido, no se cae el monitor.
  }
  return {
    instancias: registro.estado().servicios,
    circuito,
    alertas: construirAlertas(registro.eventos(), circuito).slice(0, 50),
    rechazosRecientes: auditoria.slice(-20).reverse(),
  };
}

module.exports = { construirMonitor, construirAlertas, mensaje };
