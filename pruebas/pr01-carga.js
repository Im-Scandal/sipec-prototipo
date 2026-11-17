// PR-01 Carga en hora pico (ESC-01), sin dependencias externas.
// 800 usuarios virtuales navegan el menú y siguen sus pedidos mientras se crean y pagan
// hasta 60 pedidos/min. Mide la latencia de confirmación (POST /pedidos) y verifica que
// ningún pedido pagado se pierda.
//
//   node pruebas/pr01-carga.js            # 800 usuarios, 10 min (como el documento)
//   USUARIOS=800 DURACION_S=120 node pruebas/pr01-carga.js
const crypto = require('crypto');

const URL_GW = (process.env.SIPEC_URL || 'http://127.0.0.1:8080') + '/api/v1';
const USUARIOS = parseInt(process.env.USUARIOS || '800', 10);
const DURACION_S = parseInt(process.env.DURACION_S || '600', 10);
const PEDIDOS_MIN = parseInt(process.env.PEDIDOS_POR_MIN || '60', 10);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : 0; };

const metricas = { crear: [], pagar: [], menu: [], estado: [], errores: 0, codigos: {} };
async function api(metodo, ruta, token, cuerpo, cabeceras = {}, metrica) {
  const t0 = performance.now();
  try {
    const r = await fetch(URL_GW + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...cabeceras },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const datos = await r.json().catch(() => null);
    const ms = performance.now() - t0;
    if (metrica) metricas[metrica].push(ms);
    metricas.codigos[r.status] = (metricas.codigos[r.status] || 0) + 1;
    if (r.status >= 500) metricas.errores++;
    return { estado: r.status, datos };
  } catch (e) {
    metricas.errores++;
    return { estado: 0, datos: { error: e.message } };
  }
}

(async () => {
  console.log(`PR-01: ${USUARIOS} usuarios, ${PEDIDOS_MIN} pedidos/min, ${DURACION_S} s`);
  const admin = (await api('POST', '/auth/login', null, { correo: 'admin@uan.edu.co', clave: 'sipec123' })).datos.token;
  // El objetivo es medir latencia, no la capacidad de cocina: se amplían los cupos.
  for (const f of (await api('GET', '/admin/reporte-hora-pico', admin)).datos.franjas) {
    await api('PUT', `/admin/franjas/${f.franja}/cupo`, admin, { cupoMax: f.activos + 500 });
  }

  console.log('iniciando sesión de los usuarios virtuales…');
  const tokens = [];
  for (let i = 1; i <= USUARIOS; i += 40) {
    const lote = await Promise.all(Array.from({ length: Math.min(40, USUARIOS - i + 1) }, (_, k) => api('POST', '/auth/login', null, { correo: `cliente${i + k}@uan.edu.co`, clave: 'sipec123' })));
    for (const r of lote) tokens.push(r.datos.token);
    await esperar(1000);
  }
  const franjas = (await api('GET', '/franjas?cafeteria=1', tokens[0])).datos.franjas.map((f) => f.id);
  const ocupados = new Set();
  const pagados = [];
  let activo = true;
  const fin = Date.now() + DURACION_S * 1000;

  // Navegación: cada usuario consulta el menú o el estado de su pedido cada 4-10 s.
  const navegar = tokens.map(async (t, i) => {
    await esperar(Math.random() * 8000);
    while (activo) {
      const propio = pagados.find((p) => p.i === i);
      if (propio && Math.random() < 0.5) await api('GET', `/pedidos/${propio.id}`, t, null, {}, 'estado');
      else await api('GET', '/menu/1', t, null, {}, 'menu');
      await esperar(4000 + Math.random() * 6000);
    }
  });

  // Pedidos: tasa constante de PEDIDOS_MIN por minuto.
  const intervalo = 60000 / PEDIDOS_MIN;
  const pedidos = [];
  let n = 0;
  const reloj = setInterval(() => {
    if (Date.now() > fin) return;
    const libres = tokens.map((_, i) => i).filter((i) => !ocupados.has(i));
    const i = libres[Math.floor(Math.random() * libres.length)];
    if (i === undefined) return;
    ocupados.add(i);
    n++;
    pedidos.push((async () => {
      const t = tokens[i];
      const items = [{ productoId: ['p-ejecutivo', 'p-vegetariano', 'p-sopa'][n % 3], cantidad: 1 }, { productoId: 'p-jugo', cantidad: 1 }];
      const c = await api('POST', '/pedidos', t, { cafeteriaId: 1, franjaId: franjas[n % franjas.length], items }, { 'idempotency-key': crypto.randomUUID() }, 'crear');
      if (c.estado === 409 && c.datos && c.datos.motivo === 'PEDIDO_EN_CURSO') { ocupados.delete(i); return; }
      if (c.estado !== 202) return;
      const p = await api('POST', `/pedidos/${c.datos.id}/pagar`, t, null, { 'idempotency-key': crypto.randomUUID() }, 'pagar');
      if (p.estado === 202) pagados.push({ i, id: c.datos.id, t });
    })());
  }, intervalo);

  const progreso = setInterval(() => {
    console.log(`  t=${Math.round((DURACION_S * 1000 - (fin - Date.now())) / 1000)} s · pedidos ${metricas.crear.length} · p95 confirmación ${Math.round(pct(metricas.crear, 95))} ms · consultas ${metricas.menu.length + metricas.estado.length} · errores ${metricas.errores}`);
  }, 15000);

  while (Date.now() < fin) await esperar(500);
  clearInterval(reloj);
  await Promise.all(pedidos);
  activo = false;
  clearInterval(progreso);
  await Promise.all(navegar);

  console.log('verificando que ningún pedido pagado se haya perdido…');
  let pendientes = pagados;
  for (let intento = 0; intento < 30 && pendientes.length; intento++) {
    const estados = await Promise.all(pendientes.map((p) => api('GET', `/pedidos/${p.id}`, p.t)));
    pendientes = pendientes.filter((p, k) => estados[k].datos.estado !== 'CONFIRMADO');
    if (pendientes.length) await esperar(2000);
  }

  const p95 = pct(metricas.crear, 95);
  const consultas = metricas.menu.length + metricas.estado.length;
  console.log('\nResultados PR-01');
  console.log(`  pedidos creados ............ ${metricas.crear.length} (${(metricas.crear.length / (DURACION_S / 60)).toFixed(1)}/min)`);
  console.log(`  confirmación p50/p95/p99 ... ${Math.round(pct(metricas.crear, 50))} / ${Math.round(p95)} / ${Math.round(pct(metricas.crear, 99))} ms`);
  console.log(`  pago p95 ................... ${Math.round(pct(metricas.pagar, 95))} ms`);
  console.log(`  consultas (menú y estado) .. ${consultas} (${(consultas / DURACION_S).toFixed(1)}/s), p95 ${Math.round(pct([...metricas.menu, ...metricas.estado], 95))} ms`);
  console.log(`  códigos HTTP ............... ${JSON.stringify(metricas.codigos)}`);
  console.log(`  pedidos pagados perdidos ... ${pendientes.length} de ${pagados.length}`);
  const ok = p95 <= 2000 && pendientes.length === 0 && metricas.errores === 0;
  console.log(`\n${ok ? '✔' : '✘'} Criterio PR-01 (p95 ≤ 2 s, 0 pedidos perdidos, sin errores 5xx): ${ok ? 'CUMPLE' : 'NO CUMPLE'}`);
  process.exit(ok ? 0 : 1);
})();
