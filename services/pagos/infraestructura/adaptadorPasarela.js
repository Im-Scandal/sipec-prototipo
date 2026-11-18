// AdaptadorPasarela: implementación del puerto PagoPort (DD-09, ESC-07).
// Toda llamada a la pasarela pasa por aquí y está protegida por:
//   - timeout de 3 s (detección de excepciones, ESC-03);
//   - circuit breaker (opossum): se abre con 5 fallos en 10 s o con >= 50 % de fallos en 10 s
//     (mínimo 5 llamadas), y se prueba de nuevo (semiabierto) a los 30 s;
//   - bulkhead: máximo 20 llamadas concurrentes hacia la pasarela;
//   - reintento con retroceso exponencial (0,5 s y 1 s) solo para errores transitorios
//     rápidos (conexión rechazada o 5xx), nunca para timeouts.
// Para usar otra pasarela (p. ej. Wompi) basta con escribir otro adaptador con los mismos
// métodos: crearTransaccion, consultarTransaccion y reembolsar.
const CircuitBreaker = require('opossum');
const { env, envInt } = require('../../../shared/config');

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

class ErrorPasarela extends Error {
  constructor(mensaje, { transitorio = false, codigo } = {}) {
    super(mensaje);
    this.transitorio = transitorio;
    this.codigo = codigo;
  }
}

function crearBulkhead(maximo) {
  let enCurso = 0;
  return async (fn) => {
    if (enCurso >= maximo) throw new ErrorPasarela('bulkhead lleno: demasiadas llamadas concurrentes a la pasarela', { codigo: 'EBULKHEAD' });
    enCurso++;
    try {
      return await fn();
    } finally {
      enCurso--;
    }
  };
}

function crearAdaptadorPasarelaSimulada({ log }) {
  const URL = env('PASARELA_URL', 'http://127.0.0.1:4000');
  const LLAVE = env('PASARELA_LLAVE_PRIVADA', 'prv_test_sipec');
  const TIMEOUT_MS = envInt('PASARELA_TIMEOUT_MS', 3000);
  const bulkhead = crearBulkhead(envInt('PASARELA_MAX_CONCURRENTES', 20));

  async function http(metodo, ruta, cuerpo) {
    let r;
    try {
      r = await fetch(`${URL}${ruta}`, {
        method: metodo,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${LLAVE}` },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const timeout = e.name === 'TimeoutError' || e.name === 'AbortError';
      throw new ErrorPasarela(timeout ? 'timeout de la pasarela' : `pasarela inalcanzable: ${e.cause ? e.cause.code || e.message : e.message}`, {
        transitorio: !timeout,
        codigo: timeout ? 'ETIMEDOUT' : 'ECONN',
      });
    }
    const datos = await r.json().catch(() => ({}));
    if (r.status >= 500) throw new ErrorPasarela(`pasarela respondió HTTP ${r.status}`, { transitorio: true, codigo: 'E5XX' });
    if (!r.ok) throw new ErrorPasarela(`pasarela rechazó la solicitud: HTTP ${r.status}`, { codigo: 'E4XX' });
    return datos.data;
  }

  // Reintento con retroceso exponencial solo para errores transitorios rápidos.
  async function conReintentos(fn) {
    const esperas = [500, 1000];
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (e) {
        if (!(e instanceof ErrorPasarela) || !e.transitorio || i >= esperas.length) throw e;
        await esperar(esperas[i]);
      }
    }
  }

  const accion = (operacion) => bulkhead(() => conReintentos(operacion));
  const breaker = new CircuitBreaker(accion, {
    name: 'pasarela',
    timeout: TIMEOUT_MS + 3000, // el timeout real lo aplica fetch; este es un tope de seguridad
    errorThresholdPercentage: 50,
    volumeThreshold: 5,
    rollingCountTimeout: 10000,
    rollingCountBuckets: 10,
    resetTimeout: envInt('CIRCUITO_REINTENTO_MS', 30000),
    // Las respuestas 4xx son errores de negocio, no fallas de la pasarela.
    errorFilter: (e) => e instanceof ErrorPasarela && e.codigo === 'E4XX',
  });
  // Historial de transiciones del circuito para la pantalla de monitoreo (Fase 1 del cierre).
  // Cada entrada: { t, tipo: CIRCUITO_ABIERTO|CIRCUITO_SEMIABIERTO|CIRCUITO_CERRADO, abiertoMs? }.
  const historial = [];
  let abiertoDesde = null;
  function registrarTransicion(tipo, extra = {}) {
    historial.push({ t: new Date().toISOString(), tipo, ...extra });
    if (historial.length > 50) historial.shift();
  }
  breaker.on('open', () => {
    abiertoDesde = Date.now();
    registrarTransicion('CIRCUITO_ABIERTO');
    log.warn('circuit breaker ABIERTO: la pasarela se considera caída');
  });
  breaker.on('halfOpen', () => {
    registrarTransicion('CIRCUITO_SEMIABIERTO');
    log.info('circuit breaker SEMIABIERTO: se probará una llamada');
  });
  breaker.on('close', () => {
    registrarTransicion('CIRCUITO_CERRADO', abiertoDesde ? { abiertoMs: Date.now() - abiertoDesde } : {});
    abiertoDesde = null;
    log.info('circuit breaker CERRADO: la pasarela responde de nuevo');
  });

  // Segunda condición de apertura del documento: 5 fallos en 10 s, aunque el porcentaje de
  // errores siga por debajo del 50 % porque hubo llamadas exitosas poco antes.
  let fallosRecientes = [];
  const registrarFallo = () => {
    const ahora = Date.now();
    fallosRecientes = fallosRecientes.filter((t) => ahora - t <= 10000);
    fallosRecientes.push(ahora);
    if (fallosRecientes.length >= 5 && !breaker.opened) {
      log.warn('5 fallos en 10 s: se abre el circuito');
      breaker.open();
    }
  };
  breaker.on('close', () => {
    fallosRecientes = [];
  });

  const disparar = async (operacion) => {
    try {
      return await breaker.fire(operacion);
    } catch (e) {
      if (e instanceof ErrorPasarela && e.codigo !== 'E4XX' && e.codigo !== 'EBULKHEAD') registrarFallo();
      if (breaker.opened && !(e instanceof ErrorPasarela)) throw new ErrorPasarela('circuito abierto: la pasarela no está disponible', { codigo: 'EOPENBREAKER' });
      throw e;
    }
  };

  return {
    crearTransaccion: ({ referencia, monto, correo }) =>
      disparar(() => http('POST', '/v1/transactions', { reference: referencia, amount_in_cents: monto * 100, currency: 'COP', customer_email: correo })),
    consultarTransaccion: (transaccionId) => disparar(() => http('GET', `/v1/transactions/${transaccionId}`)),
    reembolsar: (transaccionId) => disparar(() => http('POST', `/v1/transactions/${transaccionId}/refund`, {})),
    estadoCircuito: () => ({
      estado: breaker.opened ? 'ABIERTO' : breaker.halfOpen ? 'SEMIABIERTO' : 'CERRADO',
      abiertoHaceMs: abiertoDesde ? Date.now() - abiertoDesde : null,
      estadisticas: (({ fires, failures, timeouts, rejects, successes }) => ({ fires, failures, timeouts, rejects, successes }))(breaker.stats),
      historial: historial.slice(-30),
    }),
  };
}

module.exports = { crearAdaptadorPasarelaSimulada, ErrorPasarela };
