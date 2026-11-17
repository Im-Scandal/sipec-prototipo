// S5. Cocina y Entrega.
// - Mantiene la proyección de la cola por franja a partir de PedidoConfirmado (ESC-11).
// - Empuja los cambios a la Pantalla de Cocina por SSE, sin recargar (≤ 1 s).
// - Retira y resalta los pedidos cancelados (ESC-12).
// - Valida el QR firmado (C4) y registra la entrega una sola vez.
const fs = require('fs');
const path = require('path');
const { arrancar } = require('../../shared/arranque');
const { envInt } = require('../../shared/config');
const { asincrono, requiereRol, ErrorHttp } = require('../../shared/servicio');
const { enTransaccion } = require('../../shared/db');
const { ESQUEMA_OUTBOX, guardarEvento, manejadorIdempotente } = require('../../shared/outbox');
const { crearEvento } = require('../../shared/bus');
const { verificarQR } = require('../../shared/qr');

const clientesSSE = new Set();
const hora = (f) => new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(f));

function aDto(r) {
  return {
    pedidoId: r.pedido_id,
    numero: r.numero,
    usuarioNombre: r.usuario_nombre,
    franjaId: r.franja_id,
    franja: `${hora(r.franja_inicio)} – ${hora(r.franja_fin)}`,
    franjaInicio: r.franja_inicio,
    lineas: r.lineas,
    total: r.total,
    estado: r.estado,
    pagoEnCaja: r.pago_en_caja,
    motivoCancelacion: r.motivo_cancelacion,
    actualizado: r.actualizado,
  };
}

function difundir(tipo, fila) {
  const datos = `event: ${tipo}\ndata: ${JSON.stringify(aDto(fila))}\n\n`;
  for (const res of clientesSSE) res.write(datos);
}

const SIGUIENTE = { EN_PREPARACION: { desde: 'CONFIRMADO', evento: 'PedidoEnPreparacion' }, LISTO: { desde: 'EN_PREPARACION', evento: 'PedidoListo' } };

arrancar({
  servicio: 'cocina',
  puerto: envInt('PUERTO', 3005),
  esquemas: [fs.readFileSync(path.join(__dirname, 'esquema.sql'), 'utf8'), ESQUEMA_OUTBOX],
  usaBus: true,
  relay: true,
  rutas: (app, { pool, log }) => {
    // Cola agrupada por franja con totales por producto (táctica "agregar").
    app.get(
      '/cocina/cola',
      requiereRol('cocina', 'administrador'),
      asincrono(async (req, res) => {
        const { rows } = await pool.query(
          `SELECT * FROM cola_cocina WHERE cafeteria_id = $1 AND franja_inicio::date >= (now() AT TIME ZONE 'America/Bogota')::date - 1
           ORDER BY franja_inicio, numero`,
          [parseInt(req.query.cafeteria || '1', 10)]
        );
        const franjas = new Map();
        for (const r of rows) {
          if (!franjas.has(r.franja_id)) franjas.set(r.franja_id, { franjaId: r.franja_id, etiqueta: `${hora(r.franja_inicio)} – ${hora(r.franja_fin)}`, inicio: r.franja_inicio, pedidos: [], totales: {} });
          const f = franjas.get(r.franja_id);
          f.pedidos.push(aDto(r));
          if (['CONFIRMADO', 'EN_PREPARACION'].includes(r.estado)) {
            for (const l of r.lineas) f.totales[l.nombre] = (f.totales[l.nombre] || 0) + l.cantidad;
          }
        }
        res.json({ franjas: [...franjas.values()] });
      })
    );

    // Canal SSE de la Pantalla de Cocina.
    app.get('/cocina/stream', requiereRol('cocina', 'administrador'), (req, res) => {
      res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.flushHeaders();
      res.write('retry: 2000\n\n');
      clientesSSE.add(res);
      const latido = setInterval(() => res.write(': latido\n\n'), 15000);
      req.on('close', () => {
        clearInterval(latido);
        clientesSSE.delete(res);
      });
    });

    // Cambio de estado con un toque: CONFIRMADO → EN_PREPARACION → LISTO.
    app.patch(
      '/cocina/pedidos/:id/estado',
      requiereRol('cocina'),
      asincrono(async (req, res) => {
        const paso = SIGUIENTE[req.body && req.body.estado];
        if (!paso) throw new ErrorHttp(400, 'estado debe ser EN_PREPARACION o LISTO');
        const fila = await enTransaccion(pool, async (c) => {
          const r = await c.query('SELECT * FROM cola_cocina WHERE pedido_id = $1 FOR UPDATE', [req.params.id]);
          if (!r.rows[0]) throw new ErrorHttp(404, 'pedido no está en la cola');
          if (r.rows[0].estado !== paso.desde) throw new ErrorHttp(409, `transición inválida desde ${r.rows[0].estado}`);
          const u = await c.query('UPDATE cola_cocina SET estado = $2, actualizado = now() WHERE pedido_id = $1 RETURNING *', [req.params.id, req.body.estado]);
          const p = u.rows[0];
          await guardarEvento(c, crearEvento(paso.evento, p.pedido_id, { usuarioId: p.usuario_id, numero: p.numero, estado: p.estado, franjaId: p.franja_id }));
          return p;
        });
        difundir('actualizado', fila);
        res.json(aDto(fila));
      })
    );

    // Entrega con QR (C4): se valida la firma y el código se marca como usado.
    app.post(
      '/cocina/entregas',
      requiereRol('cocina'),
      asincrono(async (req, res) => {
        const pedidoId = verificarQR(req.body && req.body.qr);
        if (!pedidoId) {
          log.warn('QR inválido presentado en el mostrador');
          throw new ErrorHttp(400, 'código QR inválido');
        }
        const fila = await enTransaccion(pool, async (c) => {
          const r = await c.query('SELECT * FROM cola_cocina WHERE pedido_id = $1 FOR UPDATE', [pedidoId]);
          const p = r.rows[0];
          if (!p) throw new ErrorHttp(404, 'pedido no encontrado');
          if (p.qr_usado) throw new ErrorHttp(409, 'este código ya fue usado');
          if (p.estado !== 'LISTO') throw new ErrorHttp(409, `el pedido aún no está listo (estado ${p.estado})`);
          const u = await c.query("UPDATE cola_cocina SET estado = 'ENTREGADO', qr_usado = true, actualizado = now() WHERE pedido_id = $1 RETURNING *", [pedidoId]);
          await guardarEvento(c, crearEvento('PedidoEntregado', pedidoId, { usuarioId: p.usuario_id, numero: p.numero, estado: 'ENTREGADO' }));
          return u.rows[0];
        });
        difundir('actualizado', fila);
        res.json(aDto(fila));
      })
    );
  },
  consumidores: async ({ bus, pool }) => {
    const idempotente = manejadorIdempotente(pool, 'cocina', async (c, e) => {
      const d = e.payload;
      if (e.tipo === 'PedidoConfirmado') {
        await c.query(
          `INSERT INTO cola_cocina (pedido_id, numero, usuario_id, usuario_nombre, cafeteria_id, franja_id, franja_inicio, franja_fin, lineas, total, estado, pago_en_caja)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'CONFIRMADO',$11) ON CONFLICT (pedido_id) DO NOTHING`,
          [e.pedidoId, d.numero, d.usuarioId, d.usuarioNombre, d.cafeteriaId, d.franjaId, d.franjaInicio, d.franjaFin, JSON.stringify(d.lineas), d.total, !!d.pagoEnCaja]
        );
      } else {
        await c.query(
          "UPDATE cola_cocina SET estado = 'CANCELADO', motivo_cancelacion = $2, actualizado = now() WHERE pedido_id = $1 AND estado NOT IN ('ENTREGADO','CANCELADO')",
          [e.pedidoId, d.motivo || e.tipo]
        );
      }
    });
    await bus.suscribir('cocina', ['PedidoConfirmado', 'PedidoCancelado', 'PedidoExpirado'], async (evento) => {
      await idempotente(evento);
      const { rows } = await pool.query('SELECT * FROM cola_cocina WHERE pedido_id = $1', [evento.pedidoId]);
      if (rows[0]) difundir(evento.tipo === 'PedidoConfirmado' ? 'nuevo' : 'cancelado', rows[0]);
    });
  },
});
