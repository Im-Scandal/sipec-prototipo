// API Gateway de SIPEC: único punto de entrada (DD-02).
// - Autenticación: valida el JWT y propaga la identidad a los servicios (x-usuario-*).
// - Autorización por rol (RBAC) según la tabla de rutas.
// - Limitación de tasa: 10 solicitudes/s por usuario (ráfaga de 20).
// - Registro de instancias con heartbeat y ping/echo; balanceo round robin.
// - Si una réplica no responde, reintenta la solicitud en otra réplica (ESC-04).
// - Auditoría de accesos rechazados (401/403).
// - Sirve las aplicaciones web (App Comensal y Pantalla de Cocina).
const http = require('http');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const { env, envInt, comun } = require('../../shared/config');
const { crearLogger } = require('../../shared/logger');
const { crearRegistro } = require('./registroInstancias');
const { construirMonitor } = require('./monitor');

const log = crearLogger('gateway', env('INSTANCIA', 'gateway-1'));
const PUERTO = envInt('PUERTO', 8080);
const SECRETO_JWT = env('JWT_SECRETO', 'secreto-jwt-sipec-cambiar');
const { tokenInterno } = comun();
const PASARELA_URL = env('PASARELA_URL', 'http://127.0.0.1:4000');
const registro = crearRegistro({ log });

const LIMITE_IP = envInt('LIMITE_IP_POR_SEGUNDO', 50);
const TODOS = ['cliente', 'cocina', 'administrador'];
// Tabla de rutas: la primera coincidencia gana.
const RUTAS = [
  { patron: /^\/api\/v1\/auth\/login$/, servicio: 'identidad', publica: true },
  { patron: /^\/api\/v1\/pagos\/webhook$/, servicio: 'pagos', publica: true, sinLimite: true },
  { patron: /^\/api\/v1\/menu\//, servicio: 'catalogo', roles: TODOS },
  { patron: /^\/api\/v1\/cocina\/productos/, servicio: 'catalogo', roles: ['cocina', 'administrador'] },
  { patron: /^\/api\/v1\/cocina\//, servicio: 'cocina', roles: ['cocina', 'administrador'] },
  { patron: /^\/api\/v1\/pedidos\/[^/]+\/stream$/, servicio: 'notificaciones', roles: ['cliente'] },
  { patron: /^\/api\/v1\/(pedidos|franjas)(\/|$|\?)/, servicio: 'pedidos', roles: TODOS },
  { patron: /^\/api\/v1\/admin\//, servicio: 'pedidos', roles: ['administrador'] },
];

// ------------------------------------------------------------------ auditoría
const auditoria = [];
function auditar(req, estado, motivo, usuario) {
  const e = { t: new Date().toISOString(), estado, motivo, metodo: req.method, ruta: req.originalUrl.split('?')[0], usuario: usuario ? usuario.sub : null, rol: usuario ? usuario.rol : null, ip: req.ip };
  auditoria.push(e);
  if (auditoria.length > 500) auditoria.shift();
  log.warn('acceso rechazado', e);
}

// ------------------------------------------------------------------ limitación de tasa
const cubetas = new Map();
function permitir(clave, tasa = 10, rafaga = 20) {
  const ahora = Date.now();
  let c = cubetas.get(clave);
  if (!c) {
    c = { fichas: rafaga, ultimo: ahora };
    cubetas.set(clave, c);
  }
  c.fichas = Math.min(rafaga, c.fichas + ((ahora - c.ultimo) / 1000) * tasa);
  c.ultimo = ahora;
  if (c.fichas < 1) return false;
  c.fichas -= 1;
  return true;
}
setInterval(() => {
  const limite = Date.now() - 60000;
  for (const [k, c] of cubetas) if (c.ultimo < limite) cubetas.delete(k);
}, 30000).unref();

// ------------------------------------------------------------------ app
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.get('/health', (req, res) => res.json({ estado: 'ok' }));

// Rutas internas (solo con el token de la red interna).
const interno = express.Router();
interno.use((req, res, next) => (req.get('x-token-interno') === tokenInterno ? next() : res.status(403).json({ error: 'solo red interna' })));
interno.post('/instancias/heartbeat', express.json(), (req, res) => {
  const { servicio, instancia, url } = req.body || {};
  if (!servicio || !instancia || !url) return res.status(400).json({ error: 'servicio, instancia y url son obligatorios' });
  registro.latido({ servicio, instancia, url });
  res.json({ ok: true });
});
interno.get('/instancias', (req, res) => res.json(registro.estado()));
interno.get('/auditoria', (req, res) => res.json({ rechazos: auditoria.slice(-100) }));
app.use('/internal', interno);

// La interfaz principal es la app React (web/v2). La raíz y la antigua /app/
// redirigen a ella; las páginas HTML originales siguen disponibles en sus
// subcarpetas (/cocina/, /monitor/, /admin/) por si se necesitan.
app.get('/', (req, res) => res.redirect(302, '/v2/'));
app.get(['/app', '/app/'], (req, res) => res.redirect(302, '/v2/#/comensal'));

// Aplicaciones web estáticas.
const WEB = path.join(__dirname, '..', '..', 'web');
app.use(express.static(WEB, { extensions: ['html'] }));

// ------------------------------------------------------------------ monitoreo (rol administrador)
// El token se acepta en Authorization: Bearer o, para el SSE, en ?token= (como los otros SSE).
function soloAdmin(req, res, next) {
  const cabecera = req.get('authorization') || '';
  const token = cabecera.startsWith('Bearer ') ? cabecera.slice(7) : req.query.token;
  if (!token) {
    auditar(req, 401, 'sin token');
    return res.status(401).json({ error: 'se requiere autenticación' });
  }
  let usuario;
  try {
    usuario = jwt.verify(token, SECRETO_JWT, { algorithms: ['HS256'] });
  } catch (e) {
    auditar(req, 401, `token inválido: ${e.message}`);
    return res.status(401).json({ error: 'token inválido o expirado' });
  }
  if (usuario.rol !== 'administrador') {
    auditar(req, 403, 'rol no autorizado para el monitor', usuario);
    return res.status(403).json({ error: 'solo el administrador puede ver el monitor' });
  }
  req.usuario = usuario;
  next();
}

// Consulta el circuito de la pasarela por la ruta interna de Pagos (balanceada).
async function circuitoPasarela() {
  const inst = registro.elegir('pagos');
  if (!inst) throw new Error('pagos no disponible');
  const r = await fetch(`${inst.url}/internal/pagos/circuito`, { headers: { 'x-token-interno': tokenInterno }, signal: AbortSignal.timeout(2000) });
  if (!r.ok) throw new Error(`pagos respondió HTTP ${r.status}`);
  return r.json();
}
const monitorAhora = () => construirMonitor({ registro, auditoria, circuitoPasarela });

app.get('/api/v1/admin/monitor', soloAdmin, async (req, res) => {
  try {
    res.json(await monitorAhora());
  } catch (e) {
    log.error('no se pudo construir el monitor', { error: e.message });
    res.status(500).json({ error: 'no se pudo construir el monitor' });
  }
});

// SSE: envía el mismo objeto cada 1 s mientras la conexión siga abierta.
app.get('/api/v1/admin/monitor/stream', soloAdmin, (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  res.flushHeaders();
  let vivo = true;
  const enviar = async () => {
    if (!vivo) return;
    try {
      res.write(`event: monitor\ndata: ${JSON.stringify(await monitorAhora())}\n\n`);
    } catch (e) {
      log.warn('fallo al enviar el monitor por SSE', { error: e.message });
    }
  };
  enviar();
  const t = setInterval(enviar, 1000);
  req.on('close', () => { vivo = false; clearInterval(t); });
});

// Reenvía el modo de la pasarela simulada (para la demo de la pasarela caída desde el navegador).
app.post('/api/v1/admin/pasarela/modo', soloAdmin, express.json(), async (req, res) => {
  try {
    const r = await fetch(`${PASARELA_URL}/admin/modo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req.body || {}),
      signal: AbortSignal.timeout(2000),
    });
    res.status(r.status).json(await r.json());
  } catch (e) {
    log.error('no se pudo cambiar el modo de la pasarela', { error: e.message });
    res.status(502).json({ error: 'no se pudo contactar la pasarela' });
  }
});

// Proxy de la API.
app.use('/api/v1', (req, res) => {
  const ruta = req.originalUrl.split('?')[0];
  const regla = RUTAS.find((r) => r.patron.test(req.originalUrl) || r.patron.test(ruta));
  if (!regla) return res.status(404).json({ error: 'ruta no encontrada' });

  let usuario = null;
  if (!regla.publica) {
    const cabecera = req.get('authorization') || '';
    const token = cabecera.startsWith('Bearer ') ? cabecera.slice(7) : req.query.token;
    if (!token) {
      auditar(req, 401, 'sin token');
      return res.status(401).json({ error: 'se requiere autenticación' });
    }
    try {
      usuario = jwt.verify(token, SECRETO_JWT, { algorithms: ['HS256'] });
    } catch (e) {
      auditar(req, 401, `token inválido: ${e.message}`);
      return res.status(401).json({ error: 'token inválido o expirado' });
    }
    if (!regla.roles.includes(usuario.rol)) {
      auditar(req, 403, 'rol no autorizado para la ruta', usuario);
      return res.status(403).json({ error: 'no tienes permiso para esta operación' });
    }
  }
  // Por usuario: 10 solicitudes/s. Las rutas públicas (inicio de sesión) se limitan por IP con
  // un margen mayor, porque muchos estudiantes comparten la IP pública de la universidad; la
  // fuerza bruta se frena además con el bloqueo por cuenta del Servicio de Identidad.
  const permitido = regla.sinLimite || (usuario ? permitir(`u:${usuario.sub}`, 10, 20) : permitir(`ip:${req.ip}`, LIMITE_IP, LIMITE_IP * 2));
  if (!permitido) {
    return res.status(429).json({ error: 'demasiadas solicitudes; intenta en un momento' });
  }
  reenviar(req, res, regla, usuario);
});

// ------------------------------------------------------------------ reenvío con reintento
function leerCuerpo(req, limite = 100 * 1024) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let total = 0;
    req.on('data', (p) => {
      total += p.length;
      if (total > limite) {
        reject(Object.assign(new Error('cuerpo demasiado grande'), { estado: 413 }));
        req.destroy();
      } else partes.push(p);
    });
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

async function reenviar(req, res, regla, usuario) {
  let cuerpo;
  try {
    cuerpo = await leerCuerpo(req);
  } catch (e) {
    return res.status(e.estado || 400).json({ error: e.message });
  }
  const cabeceras = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (k.startsWith('x-usuario-') || k === 'x-token-interno' || k === 'host' || k === 'connection' || k === 'authorization') continue;
    cabeceras[k] = v;
  }
  if (usuario) {
    cabeceras['x-usuario-id'] = usuario.sub;
    cabeceras['x-usuario-rol'] = usuario.rol;
    cabeceras['x-usuario-nombre'] = encodeURIComponent(usuario.nombre || '');
  }
  cabeceras['x-forwarded-for'] = req.ip;
  cabeceras['content-length'] = String(cuerpo.length);
  const destino = req.originalUrl.replace(/^\/api\/v1/, '').replace(/([?&])token=[^&]*&?/, '$1').replace(/[?&]$/, '');
  const esSSE = /\/stream$/.test(destino.split('?')[0]);

  const intentados = new Set();
  const intentar = () => {
    const inst = registro.elegir(regla.servicio, intentados);
    if (!inst) {
      if (!res.headersSent) res.status(503).json({ error: `servicio ${regla.servicio} no disponible` });
      return;
    }
    intentados.add(inst.instancia);
    const url = new URL(destino, inst.url);
    const sol = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: req.method, headers: cabeceras, timeout: esSSE ? 0 : 10000 },
      (r) => {
        if ((r.statusCode === 401 || r.statusCode === 403) && usuario) auditar(req, r.statusCode, 'rechazado por el servicio (p. ej. pedido ajeno)', usuario);
        res.status(r.statusCode);
        for (const [k, v] of Object.entries(r.headers)) if (k !== 'connection' && k !== 'transfer-encoding') res.setHeader(k, v);
        res.setHeader('x-atendido-por', inst.instancia);
        if (esSSE) res.flushHeaders();
        r.pipe(res);
        req.on('close', () => r.destroy());
      }
    );
    sol.on('timeout', () => sol.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    sol.on('error', (e) => {
      if (res.headersSent) return res.end();
      // Error de conexión o timeout antes de recibir respuesta: la réplica no está atendiendo.
      // Se incluye ETIMEDOUT porque si una réplica se mata (SIGKILL) con la solicitud ya enviada,
      // el socket queda colgado hasta el timeout; hay que marcarla caída y reintentar en otra, no
      // devolver 504. Los servicios aceptan el reintento gracias a la Idempotency-Key (DD-08).
      if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT'].includes(e.code) || e.message === 'socket hang up') {
        registro.fallaDeConexion(inst);
        log.warn('réplica no responde; reintentando en otra', { servicio: regla.servicio, instancia: inst.instancia, error: e.code || e.message });
        return intentar();
      }
      res.status(504).json({ error: `el servicio ${regla.servicio} no respondió a tiempo` });
    });
    sol.end(cuerpo);
  };
  intentar();
}

app.listen(PUERTO, () => log.info('API Gateway escuchando', { puerto: PUERTO }));
