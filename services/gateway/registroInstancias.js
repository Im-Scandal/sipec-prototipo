// Registro de instancias del API Gateway (DD-10, ESC-04).
// Detección de fallas con dos tácticas complementarias:
//   - heartbeat: cada réplica envía un latido cada 5 s; 3 latidos perdidos (15 s) la retiran
//     del balanceo. Para reintegrarla se exigen 2 latidos seguidos y un /health correcto.
//   - ping/echo: el gateway consulta /health de cada réplica cada 5 s para detectar procesos
//     vivos que no pueden atender (por ejemplo, sin conexión a su base de datos).
const LIMITE_SIN_LATIDO_MS = 15000;
const LATIDOS_PARA_REINTEGRAR = 2;

function crearRegistro({ log, intervaloPingMs = 5000 }) {
  const servicios = new Map(); // servicio -> Map(instancia -> estado)
  const turnos = new Map(); // servicio -> índice round robin
  const historial = []; // eventos de detección y recuperación

  function registrarEvento(tipo, servicio, instancia, extra = {}) {
    const e = { t: new Date().toISOString(), tipo, servicio, instancia, ...extra };
    historial.push(e);
    if (historial.length > 200) historial.shift();
    log[tipo === 'RETIRADA' ? 'warn' : 'info'](`instancia ${tipo.toLowerCase()}`, { servicio, instancia, ...extra });
  }

  function latido({ servicio, instancia, url }) {
    if (!servicios.has(servicio)) servicios.set(servicio, new Map());
    const mapa = servicios.get(servicio);
    const ahora = Date.now();
    const inst = mapa.get(instancia);
    if (!inst) {
      mapa.set(instancia, { servicio, instancia, url, ultimoLatido: ahora, sano: true, retirada: false, latidosSeguidos: 1, retiradaEn: null });
      registrarEvento('REGISTRADA', servicio, instancia, { url });
      return;
    }
    inst.url = url;
    inst.latidosSeguidos = ahora - inst.ultimoLatido <= 7000 ? inst.latidosSeguidos + 1 : 1;
    inst.ultimoLatido = ahora;
    if (inst.retirada && inst.latidosSeguidos >= LATIDOS_PARA_REINTEGRAR && inst.sano) {
      inst.retirada = false;
      registrarEvento('REINTEGRADA', servicio, instancia, { fueraDeServicioMs: ahora - inst.retiradaEn });
    }
  }

  // Revisión periódica: retira las réplicas sin latidos.
  setInterval(() => {
    const ahora = Date.now();
    for (const mapa of servicios.values()) {
      for (const inst of mapa.values()) {
        if (!inst.retirada && ahora - inst.ultimoLatido > LIMITE_SIN_LATIDO_MS) {
          inst.retirada = true;
          inst.retiradaEn = ahora;
          inst.latidosSeguidos = 0;
          registrarEvento('RETIRADA', inst.servicio, inst.instancia, { motivo: '3 latidos perdidos', ultimoLatidoHaceMs: ahora - inst.ultimoLatido });
        }
      }
    }
  }, 500).unref();

  // Ping/echo sobre /health.
  setInterval(async () => {
    for (const mapa of servicios.values()) {
      for (const inst of mapa.values()) {
        if (inst.retirada && Date.now() - inst.ultimoLatido > 60000) continue;
        try {
          const r = await fetch(`${inst.url}/health`, { signal: AbortSignal.timeout(2000) });
          marcarSalud(inst, r.ok, r.ok ? null : `HTTP ${r.status}`);
        } catch (e) {
          marcarSalud(inst, false, e.name === 'TimeoutError' ? 'timeout' : 'sin conexión');
        }
      }
    }
  }, intervaloPingMs).unref();

  function marcarSalud(inst, sano, motivo) {
    if (inst.sano && !sano) registrarEvento('NO_SANA', inst.servicio, inst.instancia, { motivo });
    if (!inst.sano && sano) registrarEvento('SANA', inst.servicio, inst.instancia);
    inst.sano = sano;
  }

  // Balanceo round robin entre las réplicas disponibles.
  function elegir(servicio, excluir = new Set()) {
    const mapa = servicios.get(servicio);
    if (!mapa) return null;
    const disponibles = [...mapa.values()].filter((i) => !i.retirada && i.sano && !excluir.has(i.instancia));
    if (disponibles.length === 0) return null;
    const t = (turnos.get(servicio) || 0) % disponibles.length;
    turnos.set(servicio, t + 1);
    return disponibles[t];
  }

  function fallaDeConexion(inst) {
    marcarSalud(inst, false, 'error de conexión en el proxy');
  }

  function estado() {
    const r = {};
    for (const [servicio, mapa] of servicios) {
      r[servicio] = [...mapa.values()].map((i) => ({
        instancia: i.instancia,
        url: i.url,
        disponible: !i.retirada && i.sano,
        retirada: i.retirada,
        sano: i.sano,
        ultimoLatidoHaceMs: Date.now() - i.ultimoLatido,
      }));
    }
    return { servicios: r, historial: historial.slice(-30) };
  }

  return { latido, elegir, fallaDeConexion, estado };
}

module.exports = { crearRegistro };
