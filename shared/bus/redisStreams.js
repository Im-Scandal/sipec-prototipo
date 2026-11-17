// Adaptador Redis Streams del bus de eventos.
// Ofrece las mismas garantías que el adaptador de RabbitMQ:
// - entrega al menos una vez con ACK manual (XREADGROUP + XACK);
// - los mensajes sin ACK de una réplica caída los reclama otra réplica (XAUTOCLAIM);
// - tras 5 entregas fallidas el mensaje pasa a la DLQ ("sipec:dlq").
const Redis = require('ioredis');

const STREAM = 'sipec:eventos';
const DLQ = 'sipec:dlq';
const MAX_ENTREGAS = 5;
const RECLAMAR_TRAS_MS = 10000;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function aObjeto(campos) {
  const o = {};
  for (let i = 0; i < campos.length; i += 2) o[campos[i]] = campos[i + 1];
  return o;
}

class BusRedisStreams {
  constructor({ redisUrl, log, instancia }) {
    this.redisUrl = redisUrl;
    this.log = log;
    this.instancia = instancia;
    this.cerrando = false;
    this.conexiones = [];
  }

  async conectar() {
    this.redis = new Redis(this.redisUrl, { maxRetriesPerRequest: null });
    this.redis.on('error', (e) => this.log.error('error de Redis (bus)', { error: e.message }));
    this.conexiones.push(this.redis);
    this.log.info('bus de eventos sobre Redis Streams listo');
  }

  async publicar(evento) {
    await this.redis.xadd(STREAM, 'MAXLEN', '~', '100000', '*', 'tipo', evento.tipo, 'evento', JSON.stringify(evento));
  }

  async suscribir(cola, tipos, manejador) {
    try {
      await this.redis.xgroup('CREATE', STREAM, cola, '0', 'MKSTREAM');
    } catch (e) {
      if (!String(e.message).includes('BUSYGROUP')) throw e;
    }
    const bloqueante = this.redis.duplicate();
    bloqueante.on('error', (e) => this.log.error('error de Redis (consumidor)', { error: e.message }));
    this.conexiones.push(bloqueante);
    const filtro = new Set(tipos);

    const procesar = async (id, campos) => {
      const datos = aObjeto(campos || []);
      if (!filtro.has(datos.tipo)) {
        await this.redis.xack(STREAM, cola, id);
        return;
      }
      try {
        await manejador(JSON.parse(datos.evento));
        await this.redis.xack(STREAM, cola, id);
      } catch (e) {
        // Sin ACK: el mensaje queda pendiente y se reclamará para reintentarlo.
        this.log.warn('fallo al procesar evento; se reintentará', { cola, tipo: datos.tipo, error: e.message });
      }
    };

    // Lectura de mensajes nuevos.
    (async () => {
      while (!this.cerrando) {
        try {
          const r = await bloqueante.xreadgroup('GROUP', cola, this.instancia, 'COUNT', '20', 'BLOCK', '2000', 'STREAMS', STREAM, '>');
          if (!r) continue;
          for (const [, mensajes] of r) for (const [id, campos] of mensajes) await procesar(id, campos);
        } catch (e) {
          if (this.cerrando) break;
          this.log.error('error leyendo el stream', { cola, error: e.message });
          await esperar(1000);
        }
      }
    })();

    // Reclamo de mensajes pendientes (réplica caída o fallo de procesamiento).
    const reclamar = async () => {
      if (this.cerrando) return;
      try {
        const [, mensajes] = await this.redis.xautoclaim(STREAM, cola, this.instancia, String(RECLAMAR_TRAS_MS), '0-0', 'COUNT', '20');
        for (const [id, campos] of mensajes || []) {
          if (!campos) {
            await this.redis.xack(STREAM, cola, id);
            continue;
          }
          const info = await this.redis.xpending(STREAM, cola, id, id, '1');
          const entregas = info && info[0] ? Number(info[0][3]) : 1;
          if (entregas > MAX_ENTREGAS) {
            await this.redis.xadd(DLQ, '*', 'cola', cola, ...campos);
            await this.redis.xack(STREAM, cola, id);
            this.log.error('evento enviado a la DLQ', { cola, id });
            continue;
          }
          this.log.info('reprocesando evento pendiente', { cola, id, entregas });
          await procesar(id, campos);
        }
      } catch (e) {
        this.log.error('error al reclamar pendientes', { cola, error: e.message });
      }
      setTimeout(reclamar, 3000);
    };
    setTimeout(reclamar, 3000);
    this.log.info('suscrito al stream', { cola, tipos });
  }

  async cerrar() {
    this.cerrando = true;
    for (const c of this.conexiones) c.disconnect();
  }
}

module.exports = { BusRedisStreams };
