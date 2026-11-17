// Puerto del bus de eventos. Los servicios solo conocen esta interfaz:
//   conectar(), publicar(evento), suscribir(cola, tipos, manejador), cerrar()
// Adaptadores disponibles:
//   - rabbitmq: exchange topic "sipec.eventos", colas de quórum, ACK manual y DLQ (diseño del documento).
//   - redis: Redis Streams con grupos de consumidores, ACK manual, reclamo de pendientes y DLQ
//            (alternativa para ejecutar el prototipo sin RabbitMQ).
const crypto = require('crypto');

function crearEvento(tipo, pedidoId, payload) {
  return {
    eventId: crypto.randomUUID(),
    tipo,
    pedidoId: pedidoId || null,
    ocurridoEn: new Date().toISOString(),
    version: 1,
    payload: payload || {},
  };
}

function crearBus(tipo, opciones) {
  if (tipo === 'redis') {
    const { BusRedisStreams } = require('./redisStreams');
    return new BusRedisStreams(opciones);
  }
  const { BusRabbitMQ } = require('./rabbitmq');
  return new BusRabbitMQ(opciones);
}

module.exports = { crearBus, crearEvento };
