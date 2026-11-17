// Casos de uso del Servicio de Pagos: RegistrarPago, ProcesarWebhook, Reconciliador y Reembolso.
// Protección de los tres caminos de error del pago (DD-12): reintento (idempotencia),
// falsificación (firma) y webhook perdido (reconciliación).
const crypto = require('crypto');
const { enTransaccion } = require('../../../shared/db');
const { guardarEvento } = require('../../../shared/outbox');
const { crearEvento } = require('../../../shared/bus');
const { ErrorHttp } = require('../../../shared/servicio');
const { verificarWebhook } = require('../infraestructura/firmaWebhook');

const ESTADO_PASARELA = { APPROVED: 'APROBADO', DECLINED: 'RECHAZADO', ERROR: 'RECHAZADO', VOIDED: 'RECHAZADO' };

const aDto = (p) => ({ id: p.id, pedidoId: p.pedido_id, monto: p.monto, estado: p.estado, transaccionId: p.transaccion_id, actualizado: p.actualizado });

function crearCasosDeUso({ pool, pasarela, secretoWebhook, log }) {
  const auditar = (c, pagoId, evento, detalle = {}) =>
    c.query('INSERT INTO auditoria_pagos (pago_id, evento, detalle) VALUES ($1, $2, $3)', [pagoId, evento, JSON.stringify(detalle)]);

  // ------------------------------------------------------------- RegistrarPago (idempotente)
  async function registrarPago({ pedidoId, usuarioId, monto, idempotencyKey }) {
    if (!pedidoId || !usuarioId || !(monto > 0) || !idempotencyKey) throw new ErrorHttp(400, 'pedidoId, usuarioId, monto e idempotencyKey son obligatorios');

    // La restricción UNIQUE se inserta ANTES de llamar a la pasarela: si dos solicitudes
    // con la misma clave llegan a la vez, solo una crea el pago (R-07).
    let pago;
    try {
      const r = await pool.query(
        `INSERT INTO pagos (id, pedido_id, usuario_id, monto, idempotency_key, estado) VALUES ($1,$2,$3,$4,$5,'CREADO')
         ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
        [crypto.randomUUID(), pedidoId, usuarioId, monto, idempotencyKey]
      );
      pago = r.rows[0];
    } catch (e) {
      // Ya existe otro pago activo para el pedido (con otra clave): se devuelve ese.
      if (e.code === '23505') {
        const activo = await pool.query("SELECT * FROM pagos WHERE pedido_id = $1 AND estado IN ('CREADO','PENDIENTE','APROBADO')", [pedidoId]);
        if (activo.rows[0]) return { pago: aDto(activo.rows[0]), duplicado: true };
      }
      throw e;
    }
    if (!pago) {
      const previo = (await pool.query('SELECT * FROM pagos WHERE idempotency_key = $1', [idempotencyKey])).rows[0];
      if (previo.pedido_id !== pedidoId || previo.monto !== monto) throw new ErrorHttp(422, 'la clave de idempotencia ya se usó con otros datos');
      // Solo se vuelve a intentar con la pasarela si el intento anterior falló por ella.
      if (previo.estado !== 'ERROR_PASARELA') return { pago: aDto(previo), duplicado: true };
      pago = previo;
    } else {
      await auditar(pool, pago.id, 'PAGO_CREADO', { pedidoId, monto });
    }

    try {
      // La referencia de la transacción es el id del pago: la pasarela también es
      // idempotente por referencia, así que un reintento nunca genera un segundo cobro.
      const tx = await pasarela.crearTransaccion({ referencia: pago.id, monto, correo: `${usuarioId}@uan.edu.co` });
      const r = await pool.query(
        `UPDATE pagos SET estado = 'PENDIENTE', transaccion_id = $2, actualizado = now() WHERE id = $1 AND estado IN ('CREADO','ERROR_PASARELA') RETURNING *`,
        [pago.id, tx.id]
      );
      await auditar(pool, pago.id, 'TRANSACCION_CREADA', { transaccionId: tx.id });
      const final = r.rows[0] || (await pool.query('SELECT * FROM pagos WHERE id = $1', [pago.id])).rows[0];
      return { pago: aDto(final) };
    } catch (e) {
      log.warn('no se pudo crear la transacción en la pasarela', { pagoId: pago.id, error: e.message });
      const r = await pool.query(
        `UPDATE pagos SET estado = 'ERROR_PASARELA', actualizado = now() WHERE id = $1 AND estado IN ('CREADO','ERROR_PASARELA') RETURNING *`,
        [pago.id]
      );
      await auditar(pool, pago.id, 'ERROR_PASARELA', { error: e.message });
      const final = r.rows[0] || (await pool.query('SELECT * FROM pagos WHERE id = $1', [pago.id])).rows[0];
      return { pago: aDto(final), circuito: pasarela.estadoCircuito().estado, error: e.message };
    }
  }

  // Aplica el resultado informado por la pasarela (webhook o reconciliación).
  async function aplicarResultado(c, pago, estadoPasarela, fuente) {
    const nuevo = ESTADO_PASARELA[estadoPasarela];
    if (!nuevo || !['PENDIENTE', 'CREADO', 'ERROR_PASARELA'].includes(pago.estado)) return false;
    await c.query('UPDATE pagos SET estado = $2, actualizado = now() WHERE id = $1', [pago.id, nuevo]);
    await auditar(c, pago.id, nuevo === 'APROBADO' ? 'PAGO_APROBADO' : 'PAGO_RECHAZADO', { fuente, estadoPasarela });
    const tipo = nuevo === 'APROBADO' ? 'PagoAprobado' : 'PagoRechazado';
    await guardarEvento(c, crearEvento(tipo, pago.pedido_id, { pagoId: pago.id, monto: pago.monto, usuarioId: pago.usuario_id, fuente }));
    log.info(`pago ${nuevo.toLowerCase()}`, { pagoId: pago.id, pedidoId: pago.pedido_id, fuente });
    return true;
  }

  // ------------------------------------------------------------- ProcesarWebhook
  async function procesarWebhook(evento) {
    const motivo = verificarWebhook(evento, secretoWebhook);
    if (motivo) {
      await auditar(pool, null, 'WEBHOOK_RECHAZADO', { motivo, eventId: evento && evento.event_id });
      log.warn('webhook rechazado', { motivo, eventId: evento && evento.event_id });
      throw new ErrorHttp(401, `webhook rechazado: ${motivo}`);
    }
    const t = evento.data.transaction;
    return enTransaccion(pool, async (c) => {
      const nuevo = await c.query('INSERT INTO webhook_eventos (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [evento.event_id]);
      if (nuevo.rowCount === 0) {
        await auditar(c, null, 'WEBHOOK_REPETIDO', { eventId: evento.event_id });
        return { procesado: false, motivo: 'evento ya procesado' };
      }
      const { rows } = await c.query('SELECT * FROM pagos WHERE id = $1 FOR UPDATE', [t.reference]);
      const pago = rows[0];
      if (!pago) throw new ErrorHttp(404, 'referencia desconocida');
      if (Number(t.amount_in_cents) !== pago.monto * 100) {
        await auditar(c, pago.id, 'WEBHOOK_MONTO_INVALIDO', { recibido: t.amount_in_cents, esperado: pago.monto * 100 });
        throw new ErrorHttp(400, 'el monto no coincide con el del pedido');
      }
      const aplicado = await aplicarResultado(c, pago, t.status, 'webhook');
      return { procesado: aplicado };
    });
  }

  // ------------------------------------------------------------- Reconciliador (R-06)
  async function reconciliar(antiguedadS) {
    const { rows } = await pool.query(
      `SELECT * FROM pagos WHERE estado = 'PENDIENTE' AND transaccion_id IS NOT NULL AND actualizado < now() - make_interval(secs => $1) ORDER BY actualizado LIMIT 50`,
      [antiguedadS]
    );
    let resueltos = 0;
    for (const p of rows) {
      let tx;
      try {
        tx = await pasarela.consultarTransaccion(p.transaccion_id);
      } catch (e) {
        log.warn('reconciliación: no se pudo consultar la pasarela', { pagoId: p.id, error: e.message });
        break;
      }
      if (!ESTADO_PASARELA[tx.status]) continue;
      const ok = await enTransaccion(pool, async (c) => {
        const actual = (await c.query('SELECT * FROM pagos WHERE id = $1 FOR UPDATE', [p.id])).rows[0];
        return aplicarResultado(c, actual, tx.status, 'reconciliacion');
      });
      if (ok) resueltos++;
    }
    if (resueltos) log.info('reconciliación: pagos resueltos sin webhook', { resueltos });
    return resueltos;
  }

  // ------------------------------------------------------------- Reembolso (compensación)
  async function reembolsar(pedidoId) {
    const { rows } = await pool.query("SELECT * FROM pagos WHERE pedido_id = $1 AND estado IN ('APROBADO','REEMBOLSADO') ORDER BY creado DESC LIMIT 1", [pedidoId]);
    const pago = rows[0];
    if (!pago) return { reembolso: 'NO_APLICA' };
    if (pago.estado === 'REEMBOLSADO') return { reembolso: 'YA_REEMBOLSADO', pago: aDto(pago) };
    try {
      await pasarela.reembolsar(pago.transaccion_id);
    } catch (e) {
      throw new ErrorHttp(503, `no se pudo reembolsar ahora: ${e.message}`);
    }
    const final = await enTransaccion(pool, async (c) => {
      const r = await c.query("UPDATE pagos SET estado = 'REEMBOLSADO', actualizado = now() WHERE id = $1 AND estado = 'APROBADO' RETURNING *", [pago.id]);
      if (r.rows[0]) {
        await auditar(c, pago.id, 'PAGO_REEMBOLSADO', {});
        await guardarEvento(c, crearEvento('PagoReembolsado', pedidoId, { pagoId: pago.id, monto: pago.monto, usuarioId: pago.usuario_id }));
      }
      return r.rows[0] || pago;
    });
    return { reembolso: 'REALIZADO', pago: aDto(final) };
  }

  return { registrarPago, procesarWebhook, reconciliar, reembolsar };
}

module.exports = { crearCasosDeUso };
