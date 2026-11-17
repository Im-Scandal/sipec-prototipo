// Casos de uso del Servicio de Pedidos.
// ConfirmarPedido (U1) es una saga orquestada por este servicio (DD-04):
//   1) reservar stock en Catálogo  2) reservar cupo de la franja  3) registrar el pago en Pagos.
// Si un paso falla, se ejecutan las compensaciones en orden inverso.
const crypto = require('crypto');
const { enTransaccion } = require('../../../shared/db');
const { guardarEvento } = require('../../../shared/outbox');
const { crearEvento } = require('../../../shared/bus');
const { ErrorHttp } = require('../../../shared/servicio');
const { firmarQR } = require('../../../shared/qr');
const { envInt } = require('../../../shared/config');
const { ESTADOS, calcularTotal, validarItems, validarCancelacion, puedeTransitar } = require('../dominio/pedido');

const EXPIRA_MIN = envInt('PEDIDO_EXPIRA_MIN', 10);

function aDto(p) {
  return {
    id: p.id,
    numero: p.numero,
    estado: p.estado,
    pagoEstado: p.pago_estado,
    pagoEnCaja: p.pago_en_caja,
    total: p.total,
    lineas: p.lineas,
    cafeteriaId: p.cafeteria_id,
    franja: { id: p.franja_id, inicio: p.franja_inicio, fin: p.franja_fin },
    qr: [ESTADOS.CONFIRMADO, ESTADOS.EN_PREPARACION, ESTADOS.LISTO].includes(p.estado) ? p.qr : null,
    motivoCancelacion: p.motivo_cancelacion,
    canceladoPor: p.cancelado_por,
    usuarioId: p.usuario_id,
    usuarioNombre: p.usuario_nombre,
    creado: p.creado,
    actualizado: p.actualizado,
  };
}

// Datos que viajan en los eventos del pedido (los consumen Cocina y Notificaciones).
function datosEvento(p, extra) {
  return {
    usuarioId: p.usuario_id,
    usuarioNombre: p.usuario_nombre,
    numero: p.numero,
    cafeteriaId: p.cafeteria_id,
    franjaId: p.franja_id,
    franjaInicio: p.franja_inicio,
    franjaFin: p.franja_fin,
    lineas: p.lineas,
    total: p.total,
    estado: p.estado,
    pagoEstado: p.pago_estado,
    pagoEnCaja: p.pago_en_caja,
    ...extra,
  };
}

const SELECT_PEDIDO = `SELECT p.*, f.inicio AS franja_inicio, f.fin AS franja_fin FROM pedidos p JOIN franjas f ON f.id = p.franja_id`;

function crearCasosDeUso({ pool, cupos, franjas, clientes, log }) {
  async function cargar(c, id, bloquear = false) {
    const { rows } = await c.query(`${SELECT_PEDIDO} WHERE p.id = $1 ${bloquear ? 'FOR UPDATE OF p' : ''}`, [id]);
    return rows[0] || null;
  }

  // ---------------------------------------------------------------- Crear pedido (inicio de U1)
  async function crearPedido(usuario, { cafeteriaId = 1, franjaId, items }, idempotencyKey) {
    if (!idempotencyKey) throw new ErrorHttp(400, 'la cabecera Idempotency-Key es obligatoria');
    const error = validarItems(items);
    if (error) throw new ErrorHttp(400, error);

    const previo = await pool.query(`${SELECT_PEDIDO} WHERE p.usuario_id = $1 AND p.idempotency_key = $2`, [usuario.id, idempotencyKey]);
    if (previo.rows[0]) return { estado: 200, pedido: aDto(previo.rows[0]) };

    // Control de admisión: un solo pedido pendiente de pago por comensal.
    const enCurso = await pool.query("SELECT id FROM pedidos WHERE usuario_id = $1 AND estado = 'PENDIENTE_PAGO' LIMIT 1", [usuario.id]);
    if (enCurso.rows[0]) throw new ErrorHttp(409, 'Ya tienes un pedido pendiente de pago. Págalo o cancélalo antes de crear otro.', { motivo: 'PEDIDO_EN_CURSO', pedidoId: enCurso.rows[0].id });

    const franja = await franjas.obtener(franjaId);
    if (!franja || franja.cafeteria_id !== Number(cafeteriaId)) throw new ErrorHttp(400, 'franja inválida');

    const pedidoId = crypto.randomUUID();

    // Paso 1: reservar stock (síncrono, timeout 1 s).
    let reserva;
    try {
      reserva = await clientes.catalogo.reservarStock(pedidoId, Number(cafeteriaId), items);
    } catch (e) {
      log.warn('catálogo no respondió a tiempo', { error: e.message });
      throw new ErrorHttp(503, 'El catálogo no está disponible. Intenta de nuevo en unos segundos.');
    }
    if (reserva.estado === 409) throw new ErrorHttp(409, 'Uno de los productos se agotó. Revisa el menú actualizado.', { motivo: 'SIN_STOCK', productoId: reserva.datos && reserva.datos.productoId });
    if (!reserva.ok) throw new ErrorHttp(503, 'No se pudo reservar el stock.');

    // Paso 2: reservar el cupo de la franja de forma atómica.
    const restantes = await cupos.reservar(franja.id);
    if (restantes < 0) {
      await compensarStock(pedidoId).catch(() => {});
      const siguiente = await franjas.siguienteConCupo(franja);
      throw new ErrorHttp(409, 'La franja elegida ya no tiene cupo.', { motivo: 'FRANJA_LLENA', siguienteFranja: siguiente });
    }

    // Registro local: pedido en PENDIENTE_PAGO y evento PedidoCreado en la misma transacción.
    const lineas = reserva.datos.lineas;
    try {
      const fila = await enTransaccion(pool, async (c) => {
        await c.query(
          `INSERT INTO pedidos (id, usuario_id, usuario_nombre, cafeteria_id, franja_id, lineas, total, estado, idempotency_key)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDIENTE_PAGO',$8)`,
          [pedidoId, usuario.id, usuario.nombre, Number(cafeteriaId), franja.id, JSON.stringify(lineas), calcularTotal(lineas), idempotencyKey]
        );
        const p = await cargar(c, pedidoId);
        await guardarEvento(c, crearEvento('PedidoCreado', pedidoId, datosEvento(p)));
        return p;
      });
      return { estado: 202, pedido: aDto(fila) };
    } catch (e) {
      // Compensaciones en orden inverso.
      await cupos.liberar(franja.id, franja.cupo_max).catch(() => {});
      await compensarStock(pedidoId).catch(() => {});
      if (e.code === '23505') {
        const r = await pool.query(`${SELECT_PEDIDO} WHERE p.usuario_id = $1 AND p.idempotency_key = $2`, [usuario.id, idempotencyKey]);
        if (r.rows[0]) return { estado: 200, pedido: aDto(r.rows[0]) };
      }
      throw e;
    }
  }

  async function compensarStock(pedidoId) {
    try {
      const r = await clientes.catalogo.liberarStock(pedidoId);
      if (!r.ok) throw new Error(`catálogo respondió HTTP ${r.estado}`);
    } catch (e) {
      log.error('no se pudo liberar el stock; se reintentará', { pedidoId, error: e.message });
      throw e;
    }
  }

  // ---------------------------------------------------------------- Pagar (paso 3 de U1)
  async function pagar(usuario, pedidoId, idempotencyKey) {
    if (!idempotencyKey) throw new ErrorHttp(400, 'la cabecera Idempotency-Key es obligatoria');
    const p = await cargar(pool, pedidoId);
    if (!p || p.usuario_id !== usuario.id) throw new ErrorHttp(404, 'pedido no encontrado');
    if (p.estado !== ESTADOS.PENDIENTE_PAGO) return { pedido: aDto(p), pago: null };

    let r;
    try {
      r = await clientes.pagos.registrarPago({ pedidoId, usuarioId: usuario.id, monto: p.total, idempotencyKey });
    } catch (e) {
      r = { ok: false, estado: 503, datos: { error: e.message } };
    }
    const pago = r.ok ? r.datos.pago : null;
    // Degradación (ESC-03): si la pasarela o Pagos no responden, el pedido sigue en
    // PENDIENTE_PAGO y se ofrece pagar en caja.
    const estadoPago = pago ? pago.estado : 'ERROR_PASARELA';
    await pool.query(
      `UPDATE pedidos SET pago_estado = $2, actualizado = now() WHERE id = $1 AND estado = 'PENDIENTE_PAGO' AND pago_estado <> 'APROBADO'`,
      [pedidoId, estadoPago === 'APROBADO' ? 'PENDIENTE' : estadoPago]
    );
    const actualizado = await cargar(pool, pedidoId);
    const respuesta = { pedido: aDto(actualizado), pago, circuito: (r.datos && r.datos.circuito) || null };
    if (estadoPago === 'ERROR_PASARELA' || estadoPago === 'RECHAZADO') {
      respuesta.alternativa = 'PAGO_EN_CAJA';
      respuesta.mensaje =
        estadoPago === 'RECHAZADO'
          ? 'El pago fue rechazado. Puedes intentarlo de nuevo o pagar en caja.'
          : 'La pasarela de pagos no está disponible. Tu pedido y tu cupo están reservados: puedes reintentar o pagar en caja.';
    }
    return respuesta;
  }

  // ---------------------------------------------------------------- Pago en caja (modo degradado)
  async function pagarEnCaja(usuario, pedidoId) {
    const fila = await enTransaccion(pool, async (c) => {
      const p = await cargar(c, pedidoId, true);
      if (!p || p.usuario_id !== usuario.id) throw new ErrorHttp(404, 'pedido no encontrado');
      if (p.estado !== ESTADOS.PENDIENTE_PAGO) return p;
      if (!['ERROR_PASARELA', 'RECHAZADO'].includes(p.pago_estado)) {
        throw new ErrorHttp(409, 'El pago en caja solo se habilita cuando la pasarela falla o rechaza el pago.');
      }
      await c.query(
        `UPDATE pedidos SET estado = 'CONFIRMADO', pago_estado = 'CAJA', pago_en_caja = true, qr = $2, actualizado = now() WHERE id = $1`,
        [pedidoId, firmarQR(pedidoId)]
      );
      const n = await cargar(c, pedidoId);
      await guardarEvento(c, crearEvento('PedidoConfirmado', pedidoId, datosEvento(n)));
      return n;
    });
    return aDto(fila);
  }

  // ---------------------------------------------------------------- Cancelar (ESC-10 y ESC-12)
  async function cancelar(usuario, pedidoId, motivo) {
    const fila = await enTransaccion(pool, async (c) => {
      const p = await cargar(c, pedidoId, true);
      if (!p || (usuario.rol === 'cliente' && p.usuario_id !== usuario.id)) throw new ErrorHttp(404, 'pedido no encontrado');
      if (p.estado === ESTADOS.CANCELADO) return p;
      const error = validarCancelacion(p, usuario.rol);
      if (error) throw new ErrorHttp(409, error, { estado: p.estado });
      const motivoFinal = usuario.rol === 'cliente' ? motivo || 'CANCELADO_POR_COMENSAL' : motivo || 'AGOTADO';
      await c.query(
        `UPDATE pedidos SET estado = 'CANCELADO', motivo_cancelacion = $2, cancelado_por = $3, compensado = false, actualizado = now() WHERE id = $1`,
        [pedidoId, motivoFinal, usuario.rol]
      );
      const n = await cargar(c, pedidoId);
      await guardarEvento(
        c,
        crearEvento('PedidoCancelado', pedidoId, datosEvento(n, { motivo: motivoFinal, canceladoPor: usuario.rol, reembolso: n.pago_estado === 'APROBADO' }))
      );
      return n;
    });
    const reembolso = fila.pago_estado === 'APROBADO' ? 'INICIADO' : 'NO_APLICA';
    await compensar(fila.id).catch((e) => log.warn('compensación pendiente; se reintentará', { pedidoId, error: e.message }));
    return { pedido: aDto(fila), reembolso };
  }

  // Compensaciones de un pedido cancelado o expirado. Cada paso es idempotente.
  async function compensar(pedidoId) {
    const p = await cargar(pool, pedidoId);
    if (!p || p.compensado) return;
    await compensarStock(pedidoId);
    const libera = await pool.query('UPDATE pedidos SET cupo_liberado = true WHERE id = $1 AND cupo_liberado = false RETURNING franja_id', [pedidoId]);
    if (libera.rows[0]) {
      const f = await franjas.obtener(libera.rows[0].franja_id);
      await cupos.liberar(f.id, f.cupo_max);
    }
    if (p.pago_estado === 'APROBADO') {
      const r = await clientes.pagos.reembolsar(pedidoId);
      if (!r.ok) throw new Error(`reembolso no aceptado: HTTP ${r.estado}`);
    }
    await pool.query('UPDATE pedidos SET compensado = true WHERE id = $1', [pedidoId]);
    log.info('compensación completada', { pedidoId });
  }

  // ---------------------------------------------------------------- Eventos de Pagos y Cocina
  async function alAprobarPago(c, evento) {
    const p = await cargar(c, evento.pedidoId, true);
    if (!p) throw new Error(`pedido ${evento.pedidoId} aún no existe`);
    if (p.estado === ESTADOS.PENDIENTE_PAGO) {
      await c.query(
        `UPDATE pedidos SET estado = 'CONFIRMADO', pago_estado = 'APROBADO', qr = $2, actualizado = now() WHERE id = $1`,
        [p.id, firmarQR(p.id)]
      );
      const n = await cargar(c, p.id);
      await guardarEvento(c, crearEvento('PedidoConfirmado', p.id, datosEvento(n)));
      log.info('pedido confirmado', { pedidoId: p.id, numero: p.numero });
    } else if ([ESTADOS.CANCELADO, ESTADOS.EXPIRADO].includes(p.estado) && p.pago_estado !== 'REEMBOLSADO') {
      // El pago llegó tarde para un pedido ya cancelado o expirado: se reembolsa.
      await c.query(`UPDATE pedidos SET pago_estado = 'APROBADO', compensado = false WHERE id = $1`, [p.id]);
      log.warn('pago aprobado para un pedido cerrado; se reembolsará', { pedidoId: p.id });
    }
  }

  async function alRechazarPago(c, evento) {
    const r = await c.query(
      `UPDATE pedidos SET pago_estado = 'RECHAZADO', actualizado = now() WHERE id = $1 AND estado = 'PENDIENTE_PAGO' RETURNING *`,
      [evento.pedidoId]
    );
    if (r.rows[0]) {
      const n = await cargar(c, evento.pedidoId);
      await guardarEvento(c, crearEvento('PedidoActualizado', n.id, datosEvento(n, { mensaje: 'El pago fue rechazado. Puedes reintentar o pagar en caja.' })));
    }
  }

  async function alReembolsar(c, evento) {
    const r = await c.query(`UPDATE pedidos SET pago_estado = 'REEMBOLSADO', actualizado = now() WHERE id = $1 RETURNING id`, [evento.pedidoId]);
    if (r.rows[0]) {
      const n = await cargar(c, evento.pedidoId);
      await guardarEvento(c, crearEvento('PedidoActualizado', n.id, datosEvento(n, { mensaje: 'Tu reembolso fue procesado.' })));
    }
  }

  async function alCambiarEnCocina(c, evento) {
    const destino = { PedidoEnPreparacion: 'EN_PREPARACION', PedidoListo: 'LISTO', PedidoEntregado: 'ENTREGADO' }[evento.tipo];
    const p = await cargar(c, evento.pedidoId, true);
    if (!p || !destino) return;
    if (puedeTransitar(p.estado, destino)) {
      await c.query('UPDATE pedidos SET estado = $2, actualizado = now() WHERE id = $1', [p.id, destino]);
    }
  }

  // ---------------------------------------------------------------- Tareas periódicas
  async function expirarPendientes() {
    const vencidos = await enTransaccion(pool, async (c) => {
      const { rows } = await c.query(
        `SELECT id FROM pedidos WHERE estado = 'PENDIENTE_PAGO' AND creado < now() - make_interval(mins => $1)
         ORDER BY creado LIMIT 50 FOR UPDATE SKIP LOCKED`,
        [EXPIRA_MIN]
      );
      for (const { id } of rows) {
        await c.query(`UPDATE pedidos SET estado = 'EXPIRADO', motivo_cancelacion = 'SIN_PAGO', compensado = false, actualizado = now() WHERE id = $1`, [id]);
        const n = await cargar(c, id);
        await guardarEvento(c, crearEvento('PedidoExpirado', id, datosEvento(n, { motivo: 'SIN_PAGO' })));
      }
      return rows.map((r) => r.id);
    });
    for (const id of vencidos) await compensar(id).catch(() => {});
    if (vencidos.length) log.info('pedidos expirados', { cantidad: vencidos.length });
  }

  async function reintentarCompensaciones() {
    const { rows } = await pool.query("SELECT id FROM pedidos WHERE compensado = false AND estado IN ('CANCELADO','EXPIRADO') LIMIT 20");
    for (const { id } of rows) await compensar(id).catch((e) => log.warn('compensación aún pendiente', { pedidoId: id, error: e.message }));
  }

  return { aDto, cargar, crearPedido, pagar, pagarEnCaja, cancelar, compensar, alAprobarPago, alRechazarPago, alReembolsar, alCambiarEnCocina, expirarPendientes, reintentarCompensaciones, SELECT_PEDIDO };
}

module.exports = { crearCasosDeUso };
