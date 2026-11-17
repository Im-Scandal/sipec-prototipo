// Lectura centralizada de variables de entorno con valores por defecto
// pensados para ejecutar el prototipo en local o en Docker Compose.
function env(nombre, porDefecto) {
  const v = process.env[nombre];
  if (v === undefined || v === '') {
    if (porDefecto === undefined) throw new Error(`Falta la variable de entorno ${nombre}`);
    return porDefecto;
  }
  return v;
}

function envInt(nombre, porDefecto) {
  return parseInt(env(nombre, String(porDefecto)), 10);
}

module.exports = {
  env,
  envInt,
  comun: () => ({
    redisUrl: env('REDIS_URL', 'redis://127.0.0.1:6379'),
    rabbitUrl: env('RABBITMQ_URL', 'amqp://sipec:sipec@127.0.0.1:5672'),
    bus: env('BUS', 'rabbitmq'), // rabbitmq | redis
    gatewayInterno: env('GATEWAY_INTERNO_URL', 'http://127.0.0.1:8080'),
    tokenInterno: env('TOKEN_INTERNO', 'token-interno-sipec'),
    secretoQR: env('SECRETO_QR', 'secreto-qr-sipec'),
  }),
};
