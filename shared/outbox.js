// Patrón transactional outbox (DD-05) y consumidor idempotente.
//
// guardarEvento(): se llama dentro de la misma transacción que cambia el estado del
// agregado, de modo que estado y evento se confirman juntos (R-02).
//
// iniciarRelay(): publicador que lee los eventos pendientes y los envía al bus.
// Usa FOR UPDATE SKIP LOCKED para que varias réplicas puedan publicar sin pisarse.
//
// manejadorIdempotente(): envuelve un consumidor para que un mismo eventId se procese
// una sola vez aunque el bus lo reentregue (R-08).
const { enTransaccion, esperar } = require('./db');

const ESQUEMA_OUTBOX = `
CREATE TABLE IF NOT EXISTS outbox (
  id BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  tipo TEXT NOT NULL,
  evento JSONB NOT NULL,
  creado TIMESTAMPTZ NOT NULL DEFAULT now(),
  publicado_en TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS outbox_pendientes ON outbox (id) WHERE publicado_en IS NULL;
CREATE TABLE IF NOT EXISTS eventos_procesados (
  event_id UUID NOT NULL,
  consumidor TEXT NOT NULL,
  procesado TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, consumidor)
);`;

async function guardarEvento(cliente, evento) {
  await cliente.query('INSERT INTO outbox (event_id, tipo, evento) VALUES ($1, $2, $3)', [evento.eventId, evento.tipo, evento]);
}

function iniciarRelay(pool, bus, log, { intervaloMs = 150, lote = 50 } = {}) {
  let activo = true;
  (async () => {
    while (activo) {
      let publicados = 0;
      try {
        publicados = await enTransaccion(pool, async (c) => {
          const { rows } = await c.query(
            'SELECT id, evento FROM outbox WHERE publicado_en IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED',
            [lote]
          );
          for (const fila of rows) {
            await bus.publicar(fila.evento);
            await c.query('UPDATE outbox SET publicado_en = now() WHERE id = $1', [fila.id]);
          }
          return rows.length;
        });
      } catch (e) {
        log.warn('relay del outbox: no se pudo publicar; se reintentará', { error: e.message });
        await esperar(1000);
      }
      if (publicados < lote) await esperar(intervaloMs);
    }
  })();
  return () => {
    activo = false;
  };
}

function manejadorIdempotente(pool, consumidor, fn) {
  return async (evento) => {
    await enTransaccion(pool, async (c) => {
      const r = await c.query(
        'INSERT INTO eventos_procesados (event_id, consumidor) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [evento.eventId, consumidor]
      );
      if (r.rowCount === 0) return; // duplicado: ya se procesó
      await fn(c, evento);
    });
  };
}

module.exports = { ESQUEMA_OUTBOX, guardarEvento, iniciarRelay, manejadorIdempotente };
