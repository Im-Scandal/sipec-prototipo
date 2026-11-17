// Adaptador RabbitMQ del bus de eventos (DD-07 del documento).
// - Exchange topic durable "sipec.eventos"; la routing key es el tipo de evento.
// - Cada consumidor declara una cola de quórum durable con ACK manual.
// - Tras 5 entregas fallidas el mensaje pasa a la DLQ ("sipec.dlq") por el DLX.
// - Las publicaciones usan un canal con confirmaciones del broker.
const amqp = require('amqplib');

const EXCHANGE = 'sipec.eventos';
const DLX = 'sipec.dlx';
const DLQ = 'sipec.dlq';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

class BusRabbitMQ {
  constructor({ url, log, prefetch = 10 }) {
    this.url = url;
    this.log = log;
    this.prefetch = prefetch;
    this.suscripciones = [];
    this.conexion = null;
    this.canalPublicacion = null;
    this.cerrando = false;
  }

  async conectar() {
    for (let intento = 1; !this.cerrando; intento++) {
      try {
        this.conexion = await amqp.connect(this.url);
        this.conexion.on('error', (e) => this.log.error('error en la conexión con RabbitMQ', { error: e.message }));
        this.conexion.on('close', () => {
          if (this.cerrando) return;
          this.log.warn('conexión con RabbitMQ cerrada; reconectando');
          this.conexion = null;
          this.canalPublicacion = null;
          setTimeout(() => this.conectar().catch((e) => this.log.error('no se pudo reconectar', { error: e.message })), 2000);
        });
        this.canalPublicacion = await this.conexion.createConfirmChannel();
        await this.canalPublicacion.assertExchange(EXCHANGE, 'topic', { durable: true });
        await this.canalPublicacion.assertExchange(DLX, 'fanout', { durable: true });
        await this.canalPublicacion.assertQueue(DLQ, { durable: true, arguments: { 'x-queue-type': 'quorum' } });
        await this.canalPublicacion.bindQueue(DLQ, DLX, '');
        for (const s of this.suscripciones) await this._consumir(s);
        this.log.info('conectado a RabbitMQ');
        return;
      } catch (e) {
        this.log.warn('RabbitMQ no disponible, reintentando', { intento, error: e.message });
        await esperar(Math.min(2000 * intento, 10000));
      }
    }
  }

  async publicar(evento) {
    if (!this.canalPublicacion) throw new Error('bus no conectado');
    const cuerpo = Buffer.from(JSON.stringify(evento));
    await new Promise((resolve, reject) => {
      this.canalPublicacion.publish(
        EXCHANGE,
        evento.tipo,
        cuerpo,
        { persistent: true, messageId: evento.eventId, contentType: 'application/json', type: evento.tipo },
        (err) => (err ? reject(err) : resolve())
      );
    });
  }

  async suscribir(cola, tipos, manejador) {
    const s = { cola, tipos, manejador };
    this.suscripciones.push(s);
    if (this.conexion) await this._consumir(s);
  }

  async _consumir({ cola, tipos, manejador }) {
    const canal = await this.conexion.createChannel();
    await canal.prefetch(this.prefetch);
    await canal.assertQueue(cola, {
      durable: true,
      arguments: { 'x-queue-type': 'quorum', 'x-dead-letter-exchange': DLX, 'x-delivery-limit': 5 },
    });
    for (const t of tipos) await canal.bindQueue(cola, EXCHANGE, t);
    await canal.consume(
      cola,
      async (msg) => {
        if (!msg) return;
        let evento;
        try {
          evento = JSON.parse(msg.content.toString());
        } catch (e) {
          this.log.error('mensaje inválido; se envía a la DLQ', { cola });
          canal.nack(msg, false, false);
          return;
        }
        try {
          await manejador(evento);
          canal.ack(msg);
        } catch (e) {
          // Sin ACK el mensaje vuelve a la cola y lo procesa esta u otra réplica.
          this.log.warn('fallo al procesar evento; se reentregará', { cola, tipo: evento.tipo, error: e.message });
          canal.nack(msg, false, true);
        }
      },
      { noAck: false }
    );
    this.log.info('suscrito a la cola', { cola, tipos });
  }

  async cerrar() {
    this.cerrando = true;
    if (this.conexion) await this.conexion.close().catch(() => {});
  }
}

module.exports = { BusRabbitMQ };
