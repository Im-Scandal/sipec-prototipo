// ReservaCupoAtomica (DD-06, R-03): el cupo de cada franja vive en Redis y se
// descuenta con un script Lua, que Redis ejecuta de forma atómica. Así, aunque varias
// réplicas atiendan el pico al mismo tiempo, nunca se aceptan pedidos por encima del cupo.

const LUA_RESERVAR = `
local v = redis.call('GET', KEYS[1])
if not v then return -1 end
if tonumber(v) > 0 then return redis.call('DECR', KEYS[1]) end
return -2`;

const LUA_LIBERAR = `
local v = redis.call('INCR', KEYS[1])
if v > tonumber(ARGV[1]) then return redis.call('DECR', KEYS[1]) end
return v`;

const clave = (franjaId) => `cupo:${franjaId}`;

function crearReservaCupo(redis) {
  return {
    // Devuelve los cupos restantes (>= 0), -2 si la franja está llena o -1 si no existe.
    reservar: (franjaId) => redis.eval(LUA_RESERVAR, 1, clave(franjaId)).then(Number),
    liberar: (franjaId, cupoMax) => redis.eval(LUA_LIBERAR, 1, clave(franjaId), String(cupoMax)).then(Number),
    disponibles: async (franjaIds) => {
      if (franjaIds.length === 0) return [];
      const valores = await redis.mget(...franjaIds.map(clave));
      return valores.map((v) => (v === null ? null : Math.max(0, parseInt(v, 10))));
    },
    // Inicializa el contador solo si no existe (resincronización tras reiniciar Redis).
    inicializar: (franjaId, disponibles) => redis.set(clave(franjaId), String(Math.max(0, disponibles)), 'NX'),
    ajustar: (franjaId, delta) => redis.incrby(clave(franjaId), delta),
  };
}

module.exports = { crearReservaCupo };
