// GestorFranjas (C2): genera las franjas de recogida de 15 min, mantiene su cupo en el
// almacén atómico y sugiere la siguiente franja con cupo (ESC-02, ESC-08).
const { env, envInt } = require('../../../shared/config');
const { enTransaccion } = require('../../../shared/db');

const CUPO_POR_DEFECTO = envInt('CUPO_FRANJA', 40);
const HORA_INICIO = env('FRANJAS_DESDE', '11:30');
const HORA_FIN = env('FRANJAS_HASTA', '14:30');
const MINUTOS_FRANJA = 15;
const ZONA = '-05:00'; // America/Bogota

const hoyBogota = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const aMinutos = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const aHora = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function crearGestorFranjas({ pool, cupos, log }) {
  const generadas = new Set();

  async function asegurarFranjas(cafeteriaId, fecha) {
    const marca = `${cafeteriaId}:${fecha}`;
    if (generadas.has(marca)) return;
    for (let m = aMinutos(HORA_INICIO); m + MINUTOS_FRANJA <= aMinutos(HORA_FIN); m += MINUTOS_FRANJA) {
      const id = `${cafeteriaId}-${fecha}-${aHora(m).replace(':', '')}`;
      await pool.query(
        `INSERT INTO franjas (id, cafeteria_id, fecha, inicio, fin, cupo_max) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
        [id, cafeteriaId, fecha, `${fecha}T${aHora(m)}:00${ZONA}`, `${fecha}T${aHora(m + MINUTOS_FRANJA)}:00${ZONA}`, CUPO_POR_DEFECTO]
      );
    }
    // Resincronización de estado: si Redis perdió los contadores, se reconstruyen con
    // cupo_max menos los pedidos activos de cada franja.
    const { rows } = await pool.query(
      `SELECT f.id, f.cupo_max - count(p.id) FILTER (WHERE p.estado NOT IN ('CANCELADO','EXPIRADO')) AS libres
       FROM franjas f LEFT JOIN pedidos p ON p.franja_id = f.id
       WHERE f.cafeteria_id = $1 AND f.fecha = $2 GROUP BY f.id`,
      [cafeteriaId, fecha]
    );
    for (const r of rows) await cupos.inicializar(r.id, Number(r.libres));
    generadas.add(marca);
    log.info('franjas listas', { cafeteriaId, fecha, franjas: rows.length });
  }

  async function listar(cafeteriaId, fecha = hoyBogota()) {
    await asegurarFranjas(cafeteriaId, fecha);
    const { rows } = await pool.query(
      'SELECT id, inicio, fin, cupo_max FROM franjas WHERE cafeteria_id = $1 AND fecha = $2 ORDER BY inicio',
      [cafeteriaId, fecha]
    );
    const libres = await cupos.disponibles(rows.map((r) => r.id));
    const ahora = Date.now();
    const franjas = rows.map((r, i) => ({
      id: r.id,
      inicio: r.inicio,
      fin: r.fin,
      etiqueta: `${fmt(r.inicio)} – ${fmt(r.fin)}`,
      cupoMax: r.cupo_max,
      disponibles: libres[i] ?? 0,
    }));
    // Sugerencia (iniciativa del sistema): la franja más cercana que aún no termina y
    // tiene cupo; si todas ya pasaron (p. ej. al probar de noche), la primera con cupo.
    const conCupo = franjas.filter((f) => f.disponibles > 0);
    const sugerida = conCupo.find((f) => new Date(f.fin).getTime() > ahora) || conCupo[0] || null;
    return { fecha, cafeteriaId, franjas, sugerida: sugerida ? sugerida.id : null };
  }

  async function obtener(franjaId) {
    const { rows } = await pool.query('SELECT id, cafeteria_id, fecha, inicio, fin, cupo_max FROM franjas WHERE id = $1', [franjaId]);
    return rows[0] || null;
  }

  // Siguiente franja del mismo día con cupo, posterior a la indicada.
  async function siguienteConCupo(franja) {
    const { rows } = await pool.query(
      'SELECT id, inicio, fin FROM franjas WHERE cafeteria_id = $1 AND fecha = $2 AND inicio > $3 ORDER BY inicio',
      [franja.cafeteria_id, franja.fecha, franja.inicio]
    );
    const libres = await cupos.disponibles(rows.map((r) => r.id));
    const i = libres.findIndex((v) => v > 0);
    return i === -1 ? null : { id: rows[i].id, etiqueta: `${fmt(rows[i].inicio)} – ${fmt(rows[i].fin)}`, disponibles: libres[i] };
  }

  // El cupo se ajusta sin redespliegue (R-04): se aplica la diferencia al contador.
  async function cambiarCupo(franjaId, cupoMax) {
    const delta = await enTransaccion(pool, async (c) => {
      const r = await c.query('SELECT cupo_max FROM franjas WHERE id = $1 FOR UPDATE', [franjaId]);
      if (!r.rows[0]) return null;
      await c.query('UPDATE franjas SET cupo_max = $2 WHERE id = $1', [franjaId, cupoMax]);
      return cupoMax - r.rows[0].cupo_max;
    });
    if (delta === null) return null;
    if (delta !== 0) await cupos.ajustar(franjaId, delta);
    return { franjaId, cupoMax, delta };
  }

  return { asegurarFranjas, listar, obtener, siguienteConCupo, cambiarCupo, hoyBogota };
}

function fmt(fecha) {
  return new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(fecha));
}

module.exports = { crearGestorFranjas, hoyBogota, fmt };
