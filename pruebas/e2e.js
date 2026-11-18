// Pruebas de extremo a extremo de SIPEC (plan de pruebas, Tabla 25 del documento).
// Uso: node pruebas/e2e.js [flujo seguridad integridad cupos cancelacion pasarela monitor reconciliacion replica]
// Sin argumentos ejecuta todas excepto "replica" (que detiene una réplica de Pedidos).
//
// Variables:
//   SIPEC_URL      URL del gateway (por defecto http://127.0.0.1:8080)
//   PASARELA_URL   URL de la pasarela simulada (por defecto http://127.0.0.1:4000)
//   TOKEN_INTERNO  token de la red interna (para consultar el registro de instancias)
//   CMD_CAIDA / CMD_INICIO  comandos para tumbar y levantar pedidos-1 (prueba "replica")
const crypto = require('crypto');
const fs = require('fs');
const { execSync } = require('child_process');

// Los comandos por defecto (modo local) usan sintaxis de bash: `$(cat .pids/...)`.
// En Windows nativo /bin/bash no existe, así que solo lo forzamos cuando está presente;
// con los comandos de Docker (docker compose kill/start) basta la consola por defecto.
const SHELL = fs.existsSync('/bin/bash') ? '/bin/bash' : true;
const ejecutar = (cmd) => execSync(cmd, { stdio: 'ignore', shell: SHELL });

const URL_GW = process.env.SIPEC_URL || 'http://127.0.0.1:8080';
const URL_PASARELA = process.env.PASARELA_URL || 'http://127.0.0.1:4000';
const TOKEN_INTERNO = process.env.TOKEN_INTERNO || 'token-interno-sipec';
const SECRETO_EVENTOS = process.env.PASARELA_SECRETO_EVENTOS || 'secreto-eventos-pasarela';
const CMD_CAIDA = process.env.CMD_CAIDA || 'kill -9 $(cat .pids/pedidos-1)';
const CMD_INICIO = process.env.CMD_INICIO || './scripts/local.sh start pedidos-1';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
let fallos = 0;
let pasos = 0;
function comprobar(cond, texto, detalle = '') {
  pasos++;
  if (!cond) fallos++;
  console.log(`  ${cond ? '✔' : '✘'} ${texto}${detalle ? ` — ${detalle}` : ''}`);
  return cond;
}
const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : NaN;
};

async function api(metodo, ruta, { token, cuerpo, cabeceras = {} } = {}) {
  const t0 = Date.now();
  const r = await fetch(URL_GW + '/api/v1' + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...cabeceras },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { datos = texto; }
  return { estado: r.status, ok: r.ok, datos, ms: Date.now() - t0, instancia: r.headers.get('x-atendido-por') };
}
async function pasarela(metodo, ruta, cuerpo) {
  const r = await fetch(URL_PASARELA + ruta, { method: metodo, headers: { 'content-type': 'application/json' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  return r.json();
}
const gatewayInterno = (ruta) => fetch(`${URL_GW}/internal${ruta}`, { headers: { 'x-token-interno': TOKEN_INTERNO } }).then((r) => r.json());

const tokens = new Map();
async function login(correo) {
  if (tokens.has(correo)) return tokens.get(correo);
  const r = await api('POST', '/auth/login', { cuerpo: { correo, clave: 'sipec123' } });
  if (!r.ok) throw new Error(`login ${correo}: ${JSON.stringify(r.datos)}`);
  tokens.set(correo, r.datos.token);
  return r.datos.token;
}
const cliente = (i) => login(`cliente${i}@uan.edu.co`);

// Cancela los pedidos pendientes que dejó una ejecución anterior.
async function limpiar(token) {
  const r = await api('GET', '/pedidos', { token });
  for (const p of (r.datos && r.datos.pedidos) || []) {
    if (p.estado === 'PENDIENTE_PAGO') await api('POST', `/pedidos/${p.id}/cancelar`, { token, cuerpo: {} });
  }
}

async function esperarHasta(fn, ms = 10000, cada = 200) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > fin) return null;
    await esperar(cada);
  }
}
const estadoPedido = async (token, id) => (await api('GET', `/pedidos/${id}`, { token })).datos;

function escucharSSE(ruta, token) {
  const eventos = [];
  const control = new AbortController();
  (async () => {
    try {
      const r = await fetch(`${URL_GW}/api/v1${ruta}?token=${encodeURIComponent(token)}`, { signal: control.signal });
      eventos.estado = r.status;
      if (!r.ok) return;
      const lector = r.body.getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await lector.read();
        if (done) break;
        buf += Buffer.from(value).toString();
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const bloque = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const tipo = (/^event: (.*)$/m.exec(bloque) || [])[1];
          const datos = (/^data: (.*)$/m.exec(bloque) || [])[1];
          if (tipo && datos) eventos.push({ tipo, datos: JSON.parse(datos), t: Date.now() });
        }
      }
    } catch { /* cerrado */ }
  })();
  return { eventos, cerrar: () => control.abort() };
}

async function franjaSugerida(token) {
  return (await api('GET', '/franjas?cafeteria=1', { token })).datos.sugerida;
}
async function crearYPagar(token, franjaId, items = [{ productoId: 'p-ejecutivo', cantidad: 1 }]) {
  const p = await api('POST', '/pedidos', { token, cuerpo: { cafeteriaId: 1, franjaId, items }, cabeceras: { 'idempotency-key': crypto.randomUUID() } });
  if (p.estado !== 202) return { creado: p };
  const pago = await api('POST', `/pedidos/${p.datos.id}/pagar`, { token, cabeceras: { 'idempotency-key': crypto.randomUUID() } });
  return { creado: p, pago };
}

// =============================================================== PRUEBAS
const PRUEBAS = {
  // ESC-01, ESC-08, ESC-09, ESC-11 y C4: recorrido completo del pedido.
  async flujo() {
    console.log('\n▶ Flujo completo: reserva, pago, cocina y entrega con QR');
    const ana = await login('ana@uan.edu.co');
    const cocina = await login('cocina@uan.edu.co');
    await limpiar(ana);
    const menu = await api('GET', '/menu/1', { token: ana });
    comprobar(menu.ok && menu.datos.productos.length > 0, 'el menú responde con productos disponibles', `${menu.ms} ms`);
    const franja = await franjaSugerida(ana);
    comprobar(!!franja, 'el sistema sugiere una franja con cupo', franja);

    const tablero = escucharSSE('/cocina/stream', cocina);
    const clave = crypto.randomUUID();
    const cuerpo = { cafeteriaId: 1, franjaId: franja, items: [{ productoId: 'p-ejecutivo', cantidad: 1 }, { productoId: 'p-jugo', cantidad: 2 }] };
    const p = await api('POST', '/pedidos', { token: ana, cuerpo, cabeceras: { 'idempotency-key': clave } });
    comprobar(p.estado === 202 && p.datos.estado === 'PENDIENTE_PAGO', 'POST /pedidos responde 202 en PENDIENTE_PAGO', `${p.ms} ms`);
    comprobar(p.datos.total === 14000 + 2 * 4000, 'el total lo calcula el servidor (C1)', String(p.datos.total));
    const repetido = await api('POST', '/pedidos', { token: ana, cuerpo, cabeceras: { 'idempotency-key': clave } });
    comprobar(repetido.estado === 200 && repetido.datos.id === p.datos.id, 'reenviar con la misma Idempotency-Key no duplica el pedido');

    const avisos = escucharSSE(`/pedidos/${p.datos.id}/stream`, ana);
    await esperar(300);
    const t0 = Date.now();
    const pago = await api('POST', `/pedidos/${p.datos.id}/pagar`, { token: ana, cabeceras: { 'idempotency-key': crypto.randomUUID() } });
    comprobar(pago.estado === 202 && pago.datos.pago && pago.datos.pago.estado === 'PENDIENTE', 'el pago queda PENDIENTE esperando a la pasarela', `${pago.ms} ms`);
    const confirmado = await esperarHasta(async () => {
      const e = await estadoPedido(ana, p.datos.id);
      return e.estado === 'CONFIRMADO' ? e : null;
    }, 8000);
    comprobar(!!confirmado && !!confirmado.qr, 'webhook firmado → PagoAprobado → pedido CONFIRMADO con QR', confirmado ? `${Date.now() - t0} ms` : '');
    const aviso = await esperarHasta(() => avisos.eventos.find((e) => e.datos.tipo === 'PedidoConfirmado'), 3000);
    comprobar(!!aviso, 'el comensal recibe el aviso de confirmación por SSE', aviso ? `${aviso.datos.mensaje}` : '');
    const enTablero = await esperarHasta(() => tablero.eventos.find((e) => e.tipo === 'nuevo' && e.datos.pedidoId === p.datos.id), 3000);
    comprobar(!!enTablero, 'el pedido aparece en la Pantalla de Cocina por SSE, sin recargar', enTablero ? `${enTablero.t - t0} ms desde el pago` : '');

    const cola = await api('GET', '/cocina/cola', { token: cocina });
    const col = cola.datos.franjas.find((f) => f.franjaId === franja);
    comprobar(!!col && col.totales['Almuerzo ejecutivo'] >= 1, 'la cola agrupa por franja y suma los totales por producto');
    const prep = await api('PATCH', `/cocina/pedidos/${p.datos.id}/estado`, { token: cocina, cuerpo: { estado: 'EN_PREPARACION' } });
    comprobar(prep.ok, 'cocina pasa el pedido a EN_PREPARACION con un toque');
    const reflejado = await esperarHasta(async () => (await estadoPedido(ana, p.datos.id)).estado === 'EN_PREPARACION', 3000, 50);
    comprobar(!!reflejado, 'Pedidos recibe el evento PedidoEnPreparacion (consistencia eventual, TO-1)');
    const cancelarTarde = await api('POST', `/pedidos/${p.datos.id}/cancelar`, { token: ana, cuerpo: {} });
    comprobar(cancelarTarde.estado === 409, 'el comensal ya no puede cancelar un pedido en preparación', cancelarTarde.datos.error);
    const listo = await api('PATCH', `/cocina/pedidos/${p.datos.id}/estado`, { token: cocina, cuerpo: { estado: 'LISTO' } });
    comprobar(listo.ok, 'cocina marca el pedido como LISTO');
    const avisoListo = await esperarHasta(() => avisos.eventos.find((e) => e.datos.tipo === 'PedidoListo'), 3000);
    comprobar(!!avisoListo, 'el comensal recibe el aviso de «pedido listo»');
    const falso = await api('POST', '/cocina/entregas', { token: cocina, cuerpo: { qr: `${p.datos.id}.firmaFalsa1234567890ab` } });
    comprobar(falso.estado === 400, 'un QR con firma falsa se rechaza');
    const entrega = await api('POST', '/cocina/entregas', { token: cocina, cuerpo: { qr: confirmado.qr } });
    comprobar(entrega.ok && entrega.datos.estado === 'ENTREGADO', 'el QR válido registra la entrega');
    const otraVez = await api('POST', '/cocina/entregas', { token: cocina, cuerpo: { qr: confirmado.qr } });
    comprobar(otraVez.estado === 409, 'el mismo QR no se puede usar dos veces');
    const final = await esperarHasta(async () => (await estadoPedido(ana, p.datos.id)).estado === 'ENTREGADO', 3000);
    comprobar(!!final, 'Pedidos refleja el estado ENTREGADO publicado por Cocina');
    avisos.cerrar();
    tablero.cerrar();
  },

  // PR-05 (ESC-05): autenticación, autorización por rol y propiedad del recurso.
  async seguridad() {
    console.log('\n▶ PR-05 Acceso no autorizado');
    const ana = await login('ana@uan.edu.co');
    const luis = await login('luis@uan.edu.co');
    const sinToken = await api('GET', '/pedidos');
    comprobar(sinToken.estado === 401, 'sin token → 401');
    const malo = await api('GET', '/pedidos', { token: ana.slice(0, -4) + 'abcd' });
    comprobar(malo.estado === 401, 'token alterado → 401');
    const rol = await api('PATCH', '/cocina/pedidos/00000000-0000-0000-0000-000000000000/estado', { token: ana, cuerpo: { estado: 'LISTO' } });
    comprobar(rol.estado === 403, 'un cliente no puede usar rutas de cocina → 403');
    const admin = await api('PUT', '/admin/franjas/x/cupo', { token: ana, cuerpo: { cupoMax: 1 } });
    comprobar(admin.estado === 403, 'un cliente no puede cambiar cupos → 403');
    await limpiar(ana);
    const p = await api('POST', '/pedidos', { token: ana, cuerpo: { cafeteriaId: 1, franjaId: await franjaSugerida(ana), items: [{ productoId: 'p-sopa', cantidad: 1 }] }, cabeceras: { 'idempotency-key': crypto.randomUUID() } });
    const ajeno = await api('GET', `/pedidos/${p.datos.id}`, { token: luis });
    comprobar(ajeno.estado === 403, 'Luis no puede ver el pedido de Ana (BOLA) → 403');
    const ajenoCancel = await api('POST', `/pedidos/${p.datos.id}/cancelar`, { token: luis, cuerpo: {} });
    comprobar(ajenoCancel.estado === 404, 'Luis no puede cancelar el pedido de Ana');
    const directo = await fetch('http://127.0.0.1:3003/pedidos').then((r) => r.status).catch(() => 'sin acceso');
    comprobar(directo === 401 || directo === 'sin acceso', 'llamar al servicio sin pasar por el gateway no da acceso', String(directo));
    await api('POST', `/pedidos/${p.datos.id}/cancelar`, { token: ana, cuerpo: {} });
    const auditoria = await gatewayInterno('/auditoria');
    comprobar(auditoria.rechazos.length >= 5, 'los rechazos quedan en la auditoría del gateway', `${auditoria.rechazos.length} registros`);
    let bloqueo = null;
    for (let i = 0; i < 6; i++) bloqueo = await api('POST', '/auth/login', { cuerpo: { correo: 'cliente799@uan.edu.co', clave: 'mala' } });
    comprobar(bloqueo.estado === 429, 'tras 5 intentos fallidos la cuenta se bloquea temporalmente');
  },

  // PR-06 (ESC-06): idempotencia de pagos y verificación del webhook.
  async integridad() {
    console.log('\n▶ PR-06 Integridad de pagos');
    const antes = (await pasarela('GET', '/admin/transacciones')).total;
    const usuarios = await Promise.all(Array.from({ length: 50 }, (_, i) => cliente(300 + i)));
    await Promise.all(usuarios.map(limpiar));
    const franjas = (await api('GET', '/franjas?cafeteria=1', { token: usuarios[0] })).datos.franjas.filter((f) => f.disponibles > 5);
    const pedidos = await Promise.all(
      usuarios.map((t, i) => api('POST', '/pedidos', { token: t, cuerpo: { cafeteriaId: 1, franjaId: franjas[i % franjas.length].id, items: [{ productoId: 'p-sopa', cantidad: 1 }] }, cabeceras: { 'idempotency-key': crypto.randomUUID() } }))
    );
    comprobar(pedidos.every((p) => p.estado === 202), '50 pedidos creados');
    // Por cada pedido, dos pagos simultáneos con la misma clave y uno con otra clave.
    await Promise.all(
      pedidos.map((p, i) => {
        const clave = crypto.randomUUID();
        const pagar = (k) => api('POST', `/pedidos/${p.datos.id}/pagar`, { token: usuarios[i], cabeceras: { 'idempotency-key': k } });
        return Promise.all([pagar(clave), pagar(clave), pagar(crypto.randomUUID())]);
      })
    );
    const despues = (await pasarela('GET', '/admin/transacciones')).total;
    comprobar(despues - antes === 50, '150 solicitudes de pago generan exactamente 50 transacciones (0 cobros duplicados)', `${despues - antes} transacciones`);
    const confirmados = await esperarHasta(async () => {
      const e = await Promise.all(pedidos.map((p, i) => estadoPedido(usuarios[i], p.datos.id)));
      return e.every((x) => x.estado === 'CONFIRMADO') ? e : null;
    }, 15000, 500);
    comprobar(!!confirmados, 'los 50 pedidos quedan CONFIRMADOS una sola vez');

    const tx = (await pasarela('GET', '/admin/transacciones')).transacciones.at(-1);
    const evento = (cambios = {}) => {
      const e = {
        event: 'transaction.updated',
        event_id: crypto.randomUUID(),
        timestamp: Math.floor(Date.now() / 1000),
        data: { transaction: { id: tx.id, reference: tx.reference, status: 'APPROVED', amount_in_cents: tx.amount_in_cents } },
        ...cambios,
      };
      const t = e.data.transaction;
      e.signature = { checksum: crypto.createHmac('sha256', SECRETO_EVENTOS).update(`${e.event_id}.${e.timestamp}.${t.id}.${t.reference}.${t.status}.${t.amount_in_cents}`).digest('hex') };
      return e;
    };
    const enviar = (e) => fetch(`${URL_GW}/api/v1/pagos/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(e) }).then(async (r) => ({ estado: r.status, datos: await r.json() }));
    let rechazados = 0;
    for (let i = 0; i < 100; i++) {
      const e = evento();
      if (i % 2 === 0) e.signature.checksum = crypto.randomBytes(32).toString('hex');
      else e.data.transaction.amount_in_cents += 100; // monto alterado después de firmar
      if ((await enviar(e)).estado === 401) rechazados++;
    }
    comprobar(rechazados === 100, '100 webhooks falsificados o alterados → 401', `${rechazados}/100`);
    const viejo = evento({ timestamp: Math.floor(Date.now() / 1000) - 3600 });
    comprobar((await enviar(viejo)).estado === 401, 'un webhook con más de 5 minutos se rechaza (protección contra reenvío)');
    const valido = evento();
    const r1 = await enviar(valido);
    const r2 = await enviar(valido);
    comprobar(r1.estado === 200 && r2.estado === 200 && r2.datos.procesado === false, 'un webhook válido repetido no se procesa dos veces', r2.datos.motivo);
  },

  // PR-02 (ESC-02): control atómico de cupos con varias réplicas.
  async cupos() {
    console.log('\n▶ PR-02 Control de cupos');
    const admin = await login('admin@uan.edu.co');
    const franjas = (await api('GET', '/franjas?cafeteria=1', { token: admin })).datos.franjas;
    const objetivo = franjas[franjas.length - 2];
    const reporte = (await api('GET', '/admin/reporte-hora-pico', { token: admin })).datos.franjas.find((f) => f.franja === objetivo.id);
    await api('PUT', `/admin/franjas/${objetivo.id}/cupo`, { token: admin, cuerpo: { cupoMax: reporte.activos + 40 } });
    const usuarios = await Promise.all(Array.from({ length: 60 }, (_, i) => cliente(100 + i)));
    await Promise.all(usuarios.map(limpiar));
    const t0 = Date.now();
    const r = await Promise.all(
      usuarios.map((t) => api('POST', '/pedidos', { token: t, cuerpo: { cafeteriaId: 1, franjaId: objetivo.id, items: [{ productoId: 'p-vegetariano', cantidad: 1 }] }, cabeceras: { 'idempotency-key': crypto.randomUUID() } }))
    );
    const aceptados = r.filter((x) => x.estado === 202);
    const llenos = r.filter((x) => x.estado === 409 && x.datos.motivo === 'FRANJA_LLENA');
    const replicas = new Set(r.map((x) => x.instancia));
    comprobar(aceptados.length === 40, '60 solicitudes concurrentes sobre una franja con cupo 40 → exactamente 40 aceptadas', `${aceptados.length} aceptadas en ${Date.now() - t0} ms`);
    comprobar(llenos.length === 20 && llenos.every((x) => x.datos.siguienteFranja), 'las otras 20 reciben 409 con la siguiente franja sugerida', llenos[0] ? llenos[0].datos.siguienteFranja.etiqueta : '');
    comprobar(replicas.size >= 2, 'la carga se repartió entre las réplicas de Pedidos', [...replicas].join(', '));
    const despues = (await api('GET', '/franjas?cafeteria=1', { token: admin })).datos.franjas.find((f) => f.id === objetivo.id);
    comprobar(despues.disponibles === 0, 'la franja queda sin cupo disponible');
    await Promise.all(aceptados.map((x, i) => api('POST', `/pedidos/${x.datos.id}/cancelar`, { token: usuarios[r.indexOf(x)], cuerpo: {} })));
    const liberada = await esperarHasta(async () => (await api('GET', '/franjas?cafeteria=1', { token: admin })).datos.franjas.find((f) => f.id === objetivo.id).disponibles === 40, 5000);
    comprobar(!!liberada, 'al cancelar, los 40 cupos se liberan (compensación de la saga)');
  },

  // PR-09 y PR-11 (ESC-10, ESC-12): cancelación con compensaciones y reembolso.
  async cancelacion() {
    console.log('\n▶ PR-09 / PR-11 Cancelación del comensal y de cocina');
    const ana = await login('ana@uan.edu.co');
    const cocina = await login('cocina@uan.edu.co');
    await limpiar(ana);
    const franja = await franjaSugerida(ana);
    const libresAntes = (await api('GET', '/franjas?cafeteria=1', { token: ana })).datos.franjas.find((f) => f.id === franja).disponibles;
    const { creado } = await crearYPagar(ana, franja);
    await esperarHasta(async () => (await estadoPedido(ana, creado.datos.id)).estado === 'CONFIRMADO', 8000);
    const avisos = escucharSSE(`/pedidos/${creado.datos.id}/stream`, ana);
    const tablero = escucharSSE('/cocina/stream', cocina);
    await esperar(300);
    const t0 = Date.now();
    const c = await api('POST', `/pedidos/${creado.datos.id}/cancelar`, { token: ana, cuerpo: {} });
    comprobar(c.ok && c.datos.pedido.estado === 'CANCELADO' && c.datos.reembolso === 'INICIADO', 'el comensal cancela un pedido pagado en ≤ 2 s', `${Date.now() - t0} ms`);
    const reembolso = await esperarHasta(async () => (await estadoPedido(ana, creado.datos.id)).pagoEstado === 'REEMBOLSADO', 5000);
    comprobar(!!reembolso, 'el reembolso se completa automáticamente', `${Date.now() - t0} ms`);
    const aviso = await esperarHasta(() => avisos.eventos.find((e) => /reembolso/i.test(e.datos.mensaje)), 5000);
    comprobar(!!aviso && aviso.t - t0 <= 5000, 'el comensal recibe el aviso del reembolso en ≤ 5 s', aviso ? `${aviso.t - t0} ms` : '');
    const libresDespues = (await api('GET', '/franjas?cafeteria=1', { token: ana })).datos.franjas.find((f) => f.id === franja).disponibles;
    comprobar(libresDespues === libresAntes, 'el cupo de la franja se devuelve', `${libresAntes} → ${libresDespues}`);
    const enCocina = await esperarHasta(() => tablero.eventos.find((e) => e.tipo === 'cancelado' && e.datos.pedidoId === creado.datos.id), 3000);
    comprobar(!!enCocina && enCocina.t - t0 <= 1500, 'la cocina recibe el aviso de cancelación', enCocina ? `${enCocina.t - t0} ms` : '');
    avisos.cerrar();

    // Cancelación por agotado desde cocina.
    const luis = await login('luis@uan.edu.co');
    await limpiar(luis);
    const segundo = await crearYPagar(luis, franja);
    await esperarHasta(async () => (await estadoPedido(luis, segundo.creado.datos.id)).estado === 'CONFIRMADO', 8000);
    const avisosLuis = escucharSSE(`/pedidos/${segundo.creado.datos.id}/stream`, luis);
    await esperar(300);
    const t1 = Date.now();
    const ca = await api('POST', `/pedidos/${segundo.creado.datos.id}/cancelar`, { token: cocina, cuerpo: { motivo: 'AGOTADO' } });
    comprobar(ca.ok && ca.datos.pedido.motivoCancelacion === 'AGOTADO', 'cocina cancela por producto agotado', `${Date.now() - t1} ms`);
    const avisoLuis = await esperarHasta(() => avisosLuis.eventos.find((e) => e.datos.tipo === 'PedidoCancelado'), 5000);
    comprobar(!!avisoLuis && avisoLuis.t - t1 <= 5000, 'el comensal es notificado en ≤ 5 s', avisoLuis ? avisoLuis.datos.mensaje : '');
    const agotar = await api('PUT', '/cocina/productos/p-ensalada/agotado', { token: cocina, cuerpo: { agotado: true } });
    const menu = await api('GET', '/menu/1', { token: luis });
    comprobar(agotar.ok && !menu.datos.productos.some((p) => p.id === 'p-ensalada'), 'el producto agotado sale del menú de inmediato');
    await api('PUT', '/cocina/productos/p-ensalada/agotado', { token: cocina, cuerpo: { agotado: false, stock: 500 } });
    avisosLuis.cerrar();
    tablero.cerrar();
  },

  // PR-03 (ESC-03): caída de la pasarela, circuit breaker y degradación.
  async pasarela() {
    console.log('\n▶ PR-03 Caída de la pasarela');
    const usuarios = await Promise.all(Array.from({ length: 8 }, (_, i) => cliente(200 + i)));
    await Promise.all(usuarios.map(limpiar));
    const franja = await franjaSugerida(usuarios[0]);
    const pedidos = await Promise.all(usuarios.map((t) => api('POST', '/pedidos', { token: t, cuerpo: { cafeteriaId: 1, franjaId: franja, items: [{ productoId: 'p-jugo', cantidad: 1 }] }, cabeceras: { 'idempotency-key': crypto.randomUUID() } })));
    await pasarela('POST', '/admin/modo', { modo: 'caida' });
    const t0 = Date.now();
    const primeros = await Promise.all(pedidos.slice(0, 6).map((p, i) => api('POST', `/pedidos/${p.datos.id}/pagar`, { token: usuarios[i], cabeceras: { 'idempotency-key': crypto.randomUUID() } })));
    const deteccion = Date.now() - t0;
    comprobar(primeros.every((r) => r.datos.alternativa === 'PAGO_EN_CAJA'), 'con la pasarela caída se ofrece pagar en caja');
    const siguiente = await api('POST', `/pedidos/${pedidos[6].datos.id}/pagar`, { token: usuarios[6], cabeceras: { 'idempotency-key': crypto.randomUUID() } });
    comprobar(siguiente.datos.circuito === 'ABIERTO' && siguiente.ms < 1000, 'el circuito se abre y los pagos siguientes fallan rápido', `detección ${deteccion} ms; siguiente pago ${siguiente.ms} ms`);
    comprobar(deteccion <= 10000, 'falla detectada en ≤ 10 s', `${deteccion} ms`);
    const latencias = [];
    for (let i = 0; i < 20; i++) latencias.push((await api('GET', '/menu/1', { token: usuarios[7] })).ms);
    comprobar(pct(latencias, 95) < 2000, 'el menú sigue respondiendo durante la falla', `p95 ${pct(latencias, 95)} ms`);
    const caja = await api('POST', `/pedidos/${pedidos[0].datos.id}/pago-en-caja`, { token: usuarios[0] });
    comprobar(caja.ok && caja.datos.estado === 'CONFIRMADO' && caja.datos.pagoEnCaja, 'el comensal confirma con pago en caja y la cocina lo recibe marcado');
    await pasarela('POST', '/admin/modo', { modo: 'normal' });
    console.log('    … esperando a que el circuito pase a semiabierto (30 s)');
    const recuperado = await esperarHasta(async () => {
      const r = await api('POST', `/pedidos/${pedidos[7].datos.id}/pagar`, { token: usuarios[7], cabeceras: { 'idempotency-key': crypto.randomUUID() } });
      return r.datos.pago && r.datos.pago.estado === 'PENDIENTE';
    }, 45000, 3000);
    comprobar(!!recuperado, 'al volver la pasarela, el circuito se cierra y los pagos continúan');
    await Promise.all(pedidos.map((p, i) => api('POST', `/pedidos/${p.datos.id}/cancelar`, { token: usuarios[i], cuerpo: {} })));
  },

  // R-06: pago aprobado sin webhook → la reconciliación lo resuelve.
  async reconciliacion() {
    console.log('\n▶ Reconciliación de pagos sin webhook (R-06)');
    const t = await cliente(250);
    await limpiar(t);
    await pasarela('POST', '/admin/modo', { modo: 'sin_webhook' });
    const t0 = Date.now();
    const { creado } = await crearYPagar(t, await franjaSugerida(t));
    await pasarela('POST', '/admin/modo', { modo: 'normal' });
    const ok = await esperarHasta(async () => (await estadoPedido(t, creado.datos.id)).estado === 'CONFIRMADO', 150000, 2000);
    comprobar(!!ok, 'el pedido se confirma sin webhook gracias al reconciliador (≤ 2 min)', `${Math.round((Date.now() - t0) / 1000)} s`);
  },

  // Fase 1 del cierre: pantalla de monitoreo y alertas (rol administrador).
  async monitor() {
    console.log('\n▶ Monitoreo y alertas (panel del administrador)');
    const admin = await login('admin@uan.edu.co');
    const ana = await login('ana@uan.edu.co');
    const sinToken = await api('GET', '/admin/monitor');
    comprobar(sinToken.estado === 401, 'el monitor sin token → 401');
    const comoCliente = await api('GET', '/admin/monitor', { token: ana });
    comprobar(comoCliente.estado === 403, 'el monitor con rol cliente → 403');
    const m = await api('GET', '/admin/monitor', { token: admin });
    const claves = m.ok && m.datos ? Object.keys(m.datos) : [];
    comprobar(['instancias', 'circuito', 'alertas', 'rechazosRecientes'].every((k) => claves.includes(k)), 'el monitor devuelve las 4 claves', claves.join(', '));
    comprobar(Object.keys(m.datos.instancias).length > 0 && Array.isArray(m.datos.alertas), 'el monitor trae instancias registradas y la lista de alertas');

    // Abrir el circuito desde la ruta del gateway (la misma que usa el navegador en la demo).
    const usuarios = await Promise.all(Array.from({ length: 7 }, (_, i) => cliente(260 + i)));
    await Promise.all(usuarios.map(limpiar));
    const franja = await franjaSugerida(usuarios[0]);
    const pedidos = await Promise.all(usuarios.map((t) => api('POST', '/pedidos', { token: t, cuerpo: { cafeteriaId: 1, franjaId: franja, items: [{ productoId: 'p-jugo', cantidad: 1 }] }, cabeceras: { 'idempotency-key': crypto.randomUUID() } })));
    const modo = await api('POST', '/admin/pasarela/modo', { token: admin, cuerpo: { modo: 'caida' } });
    comprobar(modo.ok && modo.datos.modo === 'caida', 'el administrador pone la pasarela en «caída» desde el gateway');
    for (let i = 0; i < 6; i++) await api('POST', `/pedidos/${pedidos[i].datos.id}/pagar`, { token: usuarios[i], cabeceras: { 'idempotency-key': crypto.randomUUID() } });
    const abierto = await esperarHasta(async () => {
      const r = await api('GET', '/admin/monitor', { token: admin });
      return r.datos.alertas.find((a) => a.tipo === 'CIRCUITO_ABIERTO') ? r : null;
    }, 15000, 500);
    comprobar(!!abierto, 'tras la caída aparece una alerta CIRCUITO_ABIERTO en el monitor');
    const alertaCircuito = abierto && abierto.datos.alertas.find((a) => a.tipo === 'CIRCUITO_ABIERTO');
    comprobar(!!alertaCircuito && alertaCircuito.nivel === 'critica', 'la alerta CIRCUITO_ABIERTO tiene nivel crítico', alertaCircuito ? alertaCircuito.detalle : '');
    await api('POST', '/admin/pasarela/modo', { token: admin, cuerpo: { modo: 'normal' } });
    await Promise.all(pedidos.map((p, i) => api('POST', `/pedidos/${p.datos.id}/cancelar`, { token: usuarios[i], cuerpo: {} })));
  },

  // PR-04 (ESC-04): caída de una réplica de Pedidos durante la carga.
  async replica() {
    console.log('\n▶ PR-04 Caída de una réplica de Pedidos');
    const admin = await login('admin@uan.edu.co');
    for (const f of (await api('GET', '/admin/reporte-hora-pico', { token: admin })).datos.franjas) {
      await api('PUT', `/admin/franjas/${f.franja}/cupo`, { token: admin, cuerpo: { cupoMax: f.activos + 100 } });
    }
    const usuarios = await Promise.all(Array.from({ length: 30 }, (_, i) => cliente(400 + i)));
    await Promise.all(usuarios.map(limpiar));
    const franjas = (await api('GET', '/franjas?cafeteria=1', { token: usuarios[0] })).datos.franjas.filter((f) => f.disponibles > 10).map((f) => f.id);
    let activo = true;
    const resultados = [];
    const creados = [];
    const carga = usuarios.map(async (t, i) => {
      while (activo) {
        const r = await crearYPagar(t, franjas[i % franjas.length]).catch((e) => ({ creado: { estado: 0, datos: { error: e.message } } }));
        resultados.push(r.creado.estado);
        if (r.creado.estado === 202) creados.push({ t, id: r.creado.datos.id, pagado: !!(r.pago && r.pago.ok) });
        await esperar(1500);
        if (r.creado.estado === 202) {
          const e = await estadoPedido(t, r.creado.datos.id);
          if (e.estado === 'PENDIENTE_PAGO') await api('POST', `/pedidos/${r.creado.datos.id}/cancelar`, { token: t, cuerpo: {} });
        }
      }
    });
    await esperar(4000);
    const t0 = Date.now();
    console.log(`    … tumbando pedidos-1: ${CMD_CAIDA}`);
    ejecutar(CMD_CAIDA);
    // Detección (DD-10): ping/echo y errores de conexión marcan la réplica como no sana;
    // el heartbeat la retira tras 3 latidos perdidos.
    const buscar = (tipo) => async () => (await gatewayInterno('/instancias')).historial.find((e) => e.tipo === tipo && e.instancia === 'pedidos-1' && new Date(e.t).getTime() >= t0);
    const noSana = await esperarHasta(buscar('NO_SANA'), 30000, 250);
    const retirada = await esperarHasta(buscar('RETIRADA'), 30000, 250);
    const tNoSana = noSana ? new Date(noSana.t).getTime() - t0 : null;
    const tRetirada = retirada ? new Date(retirada.t).getTime() - t0 : null;
    comprobar(noSana && tNoSana <= 15000, 'la falla se detecta en ≤ 15 s (ping/echo y error de conexión)', noSana ? `${tNoSana} ms` : 'sin detección');
    comprobar(retirada && tRetirada <= 16000, 'el heartbeat retira la réplica tras 3 latidos perdidos (≈ 15 s desde el último latido)', retirada ? `${tRetirada} ms desde la caída` : 'sin retiro');
    await esperar(8000);
    console.log(`    … levantando pedidos-1: ${CMD_INICIO}`);
    ejecutar(CMD_INICIO);
    const reintegrada = await esperarHasta(async () => {
      const h = (await gatewayInterno('/instancias')).historial;
      return h.find((e) => e.tipo === 'REINTEGRADA' && e.servicio === 'pedidos' && new Date(e.t).getTime() >= t0);
    }, 60000, 1000);
    comprobar(!!reintegrada && Date.now() - t0 <= 300000, 'la réplica vuelve al balanceo: recuperación completa ≤ 5 min', reintegrada ? `${Math.round((Date.now() - t0) / 1000)} s` : '');
    activo = false;
    await Promise.all(carga);
    const errores = resultados.filter((s) => s >= 500 || s === 0).length;
    comprobar(errores === 0, 'ninguna solicitud de pedido falló durante la caída (reintento en la otra réplica)', `${resultados.length} solicitudes, ${errores} errores`);
    const pagados = creados.filter((c) => c.pagado);
    const finales = await esperarHasta(async () => {
      const e = await Promise.all(pagados.map((c) => estadoPedido(c.t, c.id)));
      return e.every((x) => x.estado !== 'PENDIENTE_PAGO') ? e : null;
    }, 30000, 1000);
    comprobar(pagados.length > 0 && !!finales, '0 pedidos pagados perdidos: todos llegaron a CONFIRMADO', `${pagados.length} pedidos pagados durante la prueba`);
    const cocina = await login('cocina@uan.edu.co');
    const cola = (await api('GET', '/cocina/cola', { token: cocina })).datos.franjas.flatMap((f) => f.pedidos.map((p) => p.pedidoId));
    const duplicados = cola.length - new Set(cola).size;
    comprobar(duplicados === 0, '0 pedidos duplicados en la cola de cocina');
  },
};

(async () => {
  const pedidas = process.argv.slice(2);
  // El bloque "monitor" abre el circuito de la pasarela, así que va después de "reconciliacion"
  // (que necesita la pasarela sana) para no dejarla a medio recuperar.
  const lista = pedidas.length ? pedidas : ['flujo', 'seguridad', 'integridad', 'cupos', 'cancelacion', 'pasarela', 'reconciliacion', 'monitor'];
  for (const n of lista) {
    try {
      await PRUEBAS[n]();
    } catch (e) {
      fallos++;
      console.log(`  ✘ la prueba "${n}" lanzó un error: ${e.stack}`);
    }
  }
  console.log(`\n${pasos - fallos}/${pasos} comprobaciones correctas${fallos ? `, ${fallos} fallidas` : ''}`);
  process.exit(fallos ? 1 : 0);
})();
