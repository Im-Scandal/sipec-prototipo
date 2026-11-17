// Arranque estándar de un microservicio de SIPEC:
// base de datos propia + esquema, Redis y bus (si los usa), app Express con /health,
// relay del outbox, heartbeat hacia el gateway y apagado ordenado.
const os = require('os');
const Redis = require('ioredis');
const { crearLogger } = require('./logger');
const { crearPool } = require('./db');
const { crearBus } = require('./bus');
const { comun, env } = require('./config');
const { crearApp, manejarErrores, escuchar } = require('./servicio');
const { iniciarRelay } = require('./outbox');
const { iniciarHeartbeat } = require('./heartbeat');

async function arrancar({ servicio, puerto, esquemas = [], usaBd = true, usaRedis = false, usaBus = false, relay = false, rutas, consumidores, tareas }) {
  const instancia = env('INSTANCIA', `${servicio}-${os.hostname()}-${process.pid}`);
  const log = crearLogger(servicio, instancia);
  const cfg = comun();
  const ctx = { servicio, instancia, log, cfg };

  if (usaBd) ctx.pool = await crearPool(env('DATABASE_URL'), log, esquemas);
  if (usaRedis) {
    ctx.redis = new Redis(cfg.redisUrl, { maxRetriesPerRequest: 2 });
    ctx.redis.on('error', (e) => log.error('error de Redis', { error: e.message }));
  }
  if (usaBus) {
    ctx.bus = crearBus(cfg.bus, { url: cfg.rabbitUrl, redisUrl: cfg.redisUrl, log, instancia });
    await ctx.bus.conectar();
  }

  const app = crearApp({
    log,
    chequeoSalud: async () => {
      if (ctx.pool) await ctx.pool.query('SELECT 1');
      if (ctx.redis) await ctx.redis.ping();
    },
  });
  rutas(app, ctx);
  manejarErrores(app);

  if (consumidores) await consumidores(ctx);
  const detener = [];
  if (relay) detener.push(iniciarRelay(ctx.pool, ctx.bus, log));
  if (tareas) detener.push(...(tareas(ctx) || []));

  const servidor = escuchar(app, puerto, log);
  const urlPropia = env('URL_PROPIA', `http://127.0.0.1:${puerto}`);
  detener.push(iniciarHeartbeat({ servicio, instancia, urlPropia, log }));

  const apagar = async (senal) => {
    log.info('apagando', { senal });
    detener.forEach((d) => d && d());
    servidor.close();
    if (ctx.bus) await ctx.bus.cerrar();
    if (ctx.redis) ctx.redis.disconnect();
    if (ctx.pool) await ctx.pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => apagar('SIGTERM'));
  process.on('SIGINT', () => apagar('SIGINT'));
  return ctx;
}

module.exports = { arrancar };
