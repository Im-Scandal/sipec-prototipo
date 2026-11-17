// S3. Servicio de Pedidos: orquestador de la saga ConfirmarPedido (U1).
// Se ejecuta con varias réplicas sin estado (el estado vive en PostgreSQL y Redis).
const fs = require('fs');
const path = require('path');
const { arrancar } = require('../../shared/arranque');
const { envInt } = require('../../shared/config');
const { ESQUEMA_OUTBOX, manejadorIdempotente } = require('../../shared/outbox');
const { crearReservaCupo } = require('./infraestructura/reservaCupo');
const clientes = require('./infraestructura/clientes');
const { crearGestorFranjas } = require('./aplicacion/gestorFranjas');
const { crearCasosDeUso } = require('./aplicacion/casosDeUso');
const { registrarRutas } = require('./api/rutas');

let casos;
let franjas;

arrancar({
  servicio: 'pedidos',
  puerto: envInt('PUERTO', 3003),
  esquemas: [fs.readFileSync(path.join(__dirname, 'esquema.sql'), 'utf8'), ESQUEMA_OUTBOX],
  usaRedis: true,
  usaBus: true,
  relay: true,
  rutas: (app, ctx) => {
    const cupos = crearReservaCupo(ctx.redis);
    franjas = crearGestorFranjas({ pool: ctx.pool, cupos, log: ctx.log });
    casos = crearCasosDeUso({ pool: ctx.pool, cupos, franjas, clientes, log: ctx.log });
    franjas.asegurarFranjas(1, franjas.hoyBogota()).catch((e) => ctx.log.error('no se pudieron generar las franjas', { error: e.message }));
    registrarRutas(app, { casos, franjas, pool: ctx.pool });
  },
  consumidores: async ({ bus, pool }) => {
    const h = (fn) => manejadorIdempotente(pool, 'pedidos', fn);
    const porTipo = {
      PagoAprobado: casos.alAprobarPago,
      PagoRechazado: casos.alRechazarPago,
      PagoReembolsado: casos.alReembolsar,
      PedidoEnPreparacion: casos.alCambiarEnCocina,
      PedidoListo: casos.alCambiarEnCocina,
      PedidoEntregado: casos.alCambiarEnCocina,
    };
    await bus.suscribir('pedidos', Object.keys(porTipo), h((c, evento) => porTipo[evento.tipo](c, evento)));
  },
  tareas: ({ log }) => {
    const t1 = setInterval(() => casos.expirarPendientes().catch((e) => log.warn('expiración fallida', { error: e.message })), 15000);
    const t2 = setInterval(() => casos.reintentarCompensaciones().catch(() => {}), 5000);
    return [() => clearInterval(t1), () => clearInterval(t2)];
  },
});
