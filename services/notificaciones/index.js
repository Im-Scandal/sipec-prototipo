// S6. Notificaciones (versión mínima del prototipo).
// Consume los eventos del pedido y avisa al comensal por SSE (en producción también
// por push y correo). Solo entrega a cada usuario los eventos de sus propios pedidos.
const { arrancar } = require('../../shared/arranque');
const { envInt } = require('../../shared/config');
const { requiereRol, ErrorHttp } = require('../../shared/servicio');

const suscriptores = new Map(); // pedidoId -> Set<{ res, usuarioId }>
const duenos = new Map(); // pedidoId -> usuarioId
const vistos = new Set(); // eventIds ya notificados (idempotencia en memoria)
const enviados = []; // registro de envíos (últimos 200)

const hora = (f) => (f ? new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(f)) : '');

function mensaje(e) {
  const d = e.payload || {};
  const n = d.numero ? `#${d.numero}` : '';
  switch (e.tipo) {
    case 'PedidoCreado':
      return `Pedido ${n} reservado. Tienes 10 minutos para pagarlo.`;
    case 'PedidoConfirmado':
      return d.pagoEnCaja
        ? `Pedido ${n} confirmado con pago en caja. Recógelo entre ${hora(d.franjaInicio)} y ${hora(d.franjaFin)} y paga al recibirlo.`
        : `¡Pago aprobado! Pedido ${n} confirmado. Recógelo entre ${hora(d.franjaInicio)} y ${hora(d.franjaFin)}.`;
    case 'PedidoActualizado':
      return d.mensaje || `Pedido ${n} actualizado.`;
    case 'PedidoEnPreparacion':
      return `La cocina empezó a preparar tu pedido ${n}.`;
    case 'PedidoListo':
      return `¡Tu pedido ${n} está listo! Presenta tu código QR en el mostrador.`;
    case 'PedidoEntregado':
      return `Pedido ${n} entregado. ¡Buen provecho!`;
    case 'PedidoCancelado':
      return d.canceladoPor === 'cliente'
        ? `Cancelaste el pedido ${n}.${d.reembolso ? ' Tu reembolso está en proceso.' : ''}`
        : `La cocina canceló tu pedido ${n} (${d.motivo === 'AGOTADO' ? 'producto agotado' : d.motivo}).${d.reembolso ? ' Te devolveremos el dinero automáticamente.' : ''}`;
    case 'PedidoExpirado':
      return `El pedido ${n} expiró porque no se completó el pago.`;
    default:
      return null;
  }
}

arrancar({
  servicio: 'notificaciones',
  puerto: envInt('PUERTO', 3006),
  usaBd: false,
  usaBus: true,
  rutas: (app) => {
    app.get('/pedidos/:id/stream', requiereRol('cliente'), (req, res, next) => {
      const pedidoId = req.params.id;
      if (duenos.has(pedidoId) && duenos.get(pedidoId) !== req.usuario.id) return next(new ErrorHttp(403, 'el pedido pertenece a otro usuario'));
      res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.flushHeaders();
      res.write('retry: 2000\n\n');
      if (!suscriptores.has(pedidoId)) suscriptores.set(pedidoId, new Set());
      const s = { res, usuarioId: req.usuario.id };
      suscriptores.get(pedidoId).add(s);
      const latido = setInterval(() => res.write(': latido\n\n'), 15000);
      req.on('close', () => {
        clearInterval(latido);
        suscriptores.get(pedidoId)?.delete(s);
      });
    });
    app.get('/internal/notificaciones', (req, res) => res.json({ enviados: enviados.slice(-50) }));
  },
  consumidores: async ({ bus, log }) => {
    const tipos = ['PedidoCreado', 'PedidoConfirmado', 'PedidoActualizado', 'PedidoEnPreparacion', 'PedidoListo', 'PedidoEntregado', 'PedidoCancelado', 'PedidoExpirado'];
    await bus.suscribir('notificaciones', tipos, async (e) => {
      if (vistos.has(e.eventId)) return;
      vistos.add(e.eventId);
      if (vistos.size > 50000) vistos.clear();
      const usuarioId = e.payload && e.payload.usuarioId;
      if (usuarioId && !duenos.has(e.pedidoId)) duenos.set(e.pedidoId, usuarioId);
      const texto = mensaje(e);
      if (!texto) return;
      const aviso = { tipo: e.tipo, pedidoId: e.pedidoId, mensaje: texto, estado: e.payload.estado, pagoEstado: e.payload.pagoEstado, enviado: new Date().toISOString() };
      for (const s of suscriptores.get(e.pedidoId) || []) {
        if (s.usuarioId === duenos.get(e.pedidoId)) s.res.write(`event: notificacion\ndata: ${JSON.stringify(aviso)}\n\n`);
      }
      enviados.push({ ...aviso, usuarioId, canal: 'sse' });
      if (enviados.length > 200) enviados.shift();
      log.info('notificación enviada', { tipo: e.tipo, pedidoId: e.pedidoId });
    });
  },
});
