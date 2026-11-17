// Táctica heartbeat (ESC-04, DD-10): cada réplica envía un latido cada 5 s al
// registro de instancias del API Gateway. Si el gateway deja de recibir 3 latidos
// seguidos (15 s), retira la réplica del balanceo.
const { comun } = require('./config');

function iniciarHeartbeat({ servicio, instancia, urlPropia, log, intervaloMs = 5000 }) {
  const { gatewayInterno, tokenInterno } = comun();
  let fallosSeguidos = 0;
  const latir = async () => {
    try {
      const r = await fetch(`${gatewayInterno}/internal/instancias/heartbeat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-token-interno': tokenInterno },
        body: JSON.stringify({ servicio, instancia, url: urlPropia }),
        signal: AbortSignal.timeout(2000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (fallosSeguidos > 0) log.info('heartbeat restablecido con el gateway');
      fallosSeguidos = 0;
    } catch (e) {
      fallosSeguidos++;
      if (fallosSeguidos === 1 || fallosSeguidos % 12 === 0) log.warn('no se pudo enviar el heartbeat', { error: e.message });
    }
  };
  latir();
  const t = setInterval(latir, intervaloMs);
  return () => clearInterval(t);
}

module.exports = { iniciarHeartbeat };
