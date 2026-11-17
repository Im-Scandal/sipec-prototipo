// Acceso a PostgreSQL: un pool por servicio (patrón "base de datos por servicio").
const { Pool } = require('pg');

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function crearPool(url, log, esquemas = []) {
  const pool = new Pool({ connectionString: url, max: 20 });
  pool.on('error', (e) => log.error('error en el pool de PostgreSQL', { error: e.message }));
  // Espera a que la base esté disponible (útil al arrancar con Docker Compose).
  for (let intento = 1; ; intento++) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (e) {
      if (intento >= 30) throw e;
      log.warn('PostgreSQL no disponible, reintentando', { intento, error: e.message });
      await esperar(2000);
    }
  }
  if (esquemas.length) {
    const sql = esquemas.join('\n');
    // Un candado de asesoría evita que dos réplicas creen el esquema a la vez.
    const c = await pool.connect();
    try {
      await c.query('SELECT pg_advisory_lock(42)');
      await c.query(sql);
    } finally {
      await c.query('SELECT pg_advisory_unlock(42)').catch(() => {});
      c.release();
    }
  }
  return pool;
}

// Ejecuta fn dentro de una transacción local.
async function enTransaccion(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

module.exports = { crearPool, enTransaccion, esperar };
