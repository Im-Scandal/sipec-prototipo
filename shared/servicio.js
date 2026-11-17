// Utilidades comunes a todos los microservicios:
// - creación de la app Express con /health (ping/echo) y manejo de errores;
// - identidad del usuario que el gateway propaga en cabeceras (x-usuario-*);
// - protección de las rutas /internal con un token compartido;
// - cliente HTTP con timeout para las llamadas síncronas de la saga.
const express = require('express');
const { comun } = require('./config');

class ErrorHttp extends Error {
  constructor(estado, mensaje, extra) {
    super(mensaje);
    this.estado = estado;
    this.extra = extra;
  }
}

function crearApp({ log, chequeoSalud }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Ping/echo: responde 200 solo si el proceso y sus dependencias están disponibles.
  app.get('/health', async (req, res) => {
    try {
      if (chequeoSalud) await chequeoSalud();
      res.json({ estado: 'ok' });
    } catch (e) {
      res.status(503).json({ estado: 'degradado', error: e.message });
    }
  });
  app.log = log;
  return app;
}

function manejarErrores(app) {
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ErrorHttp) {
      return res.status(err.estado).json({ error: err.message, ...(err.extra || {}) });
    }
    if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
    app.log.error('error no controlado', { error: err.message, stack: err.stack, ruta: req.originalUrl });
    res.status(500).json({ error: 'error interno' });
  });
}

// El gateway valida el JWT y propaga la identidad. Los servicios confían en estas
// cabeceras porque solo son accesibles desde la red interna (el gateway elimina
// cualquier cabecera x-usuario-* que envíe el cliente).
function usuario(req) {
  const id = req.get('x-usuario-id');
  if (!id) throw new ErrorHttp(401, 'no autenticado');
  return { id, rol: req.get('x-usuario-rol'), nombre: decodeURIComponent(req.get('x-usuario-nombre') || '') };
}

function requiereRol(...roles) {
  return (req, res, next) => {
    try {
      const u = usuario(req);
      if (!roles.includes(u.rol)) throw new ErrorHttp(403, 'rol no autorizado');
      req.usuario = u;
      next();
    } catch (e) {
      next(e);
    }
  };
}

function soloInterno(req, res, next) {
  if (req.get('x-token-interno') !== comun().tokenInterno) return next(new ErrorHttp(403, 'solo red interna'));
  next();
}

// Cliente HTTP con timeout (táctica "acotar tiempos de ejecución").
async function llamar(url, { metodo = 'GET', cuerpo, timeoutMs = 1000, cabeceras = {} } = {}) {
  const r = await fetch(url, {
    method: metodo,
    headers: { 'content-type': 'application/json', 'x-token-interno': comun().tokenInterno, ...cabeceras },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const texto = await r.text();
  let datos = null;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    datos = { texto };
  }
  return { estado: r.status, ok: r.ok, datos };
}

// Express 4 no captura promesas rechazadas: este envoltorio las pasa a next().
const asincrono = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function escuchar(app, puerto, log) {
  const servidor = app.listen(puerto, () => log.info('servicio escuchando', { puerto }));
  return servidor;
}

module.exports = { crearApp, manejarErrores, usuario, requiereRol, soloInterno, llamar, asincrono, escuchar, ErrorHttp };
