// PR-01 con k6 (https://k6.io): 800 usuarios virtuales y 60 pedidos/min durante 10 min.
//   k6 run pruebas/k6/pr01-carga.js
//   k6 run -e SIPEC_URL=http://localhost:8080 -e DURACION=2m pruebas/k6/pr01-carga.js
// Criterio de éxito (Tabla 25): confirmación del pedido p95 ≤ 2 s y 0 errores 5xx.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const URL_GW = (__ENV.SIPEC_URL || 'http://localhost:8080') + '/api/v1';
const USUARIOS = parseInt(__ENV.USUARIOS || '800', 10);
const DURACION = __ENV.DURACION || '10m';
const errores5xx = new Counter('errores_5xx');

export const options = {
  setupTimeout: '5m',
  scenarios: {
    navegacion: { executor: 'constant-vus', vus: USUARIOS, duration: DURACION, exec: 'navegar' },
    pedidos: { executor: 'constant-arrival-rate', rate: 60, timeUnit: '1m', duration: DURACION, preAllocatedVUs: 20, maxVUs: 100, exec: 'pedir' },
  },
  thresholds: {
    'http_req_duration{nombre:crear_pedido}': ['p(95)<2000'],
    errores_5xx: ['count==0'],
  },
};

const json = (token, extra = {}) => ({ headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...extra } });

export function setup() {
  const admin = http.post(`${URL_GW}/auth/login`, JSON.stringify({ correo: 'admin@uan.edu.co', clave: 'sipec123' }), { headers: { 'content-type': 'application/json' } }).json('token');
  // Se amplían los cupos: esta prueba mide latencia, no la capacidad de la cocina.
  for (const f of http.get(`${URL_GW}/admin/reporte-hora-pico`, json(admin)).json('franjas')) {
    http.put(`${URL_GW}/admin/franjas/${f.franja}/cupo`, JSON.stringify({ cupoMax: f.activos + 1000 }), json(admin));
  }
  const tokens = [];
  for (let i = 1; i <= USUARIOS; i++) {
    const r = http.post(`${URL_GW}/auth/login`, JSON.stringify({ correo: `cliente${i}@uan.edu.co`, clave: 'sipec123' }), { headers: { 'content-type': 'application/json' } });
    tokens.push(r.json('token'));
    if (i % 40 === 0) sleep(1);
  }
  const franjas = http.get(`${URL_GW}/franjas?cafeteria=1`, json(tokens[0])).json('franjas').map((f) => f.id);
  return { tokens, franjas };
}

export function navegar(datos) {
  const token = datos.tokens[(__VU - 1) % datos.tokens.length];
  const r = http.get(`${URL_GW}/menu/1`, Object.assign(json(token), { tags: { nombre: 'menu' } }));
  if (r.status >= 500) errores5xx.add(1);
  check(r, { 'menú 200': (x) => x.status === 200 });
  sleep(4 + Math.random() * 6);
}

export function pedir(datos) {
  const i = Math.floor(Math.random() * datos.tokens.length);
  const token = datos.tokens[i];
  const cuerpo = { cafeteriaId: 1, franjaId: datos.franjas[i % datos.franjas.length], items: [{ productoId: 'p-ejecutivo', cantidad: 1 }, { productoId: 'p-jugo', cantidad: 1 }] };
  const c = http.post(`${URL_GW}/pedidos`, JSON.stringify(cuerpo), Object.assign(json(token, { 'idempotency-key': uuidv4() }), { tags: { nombre: 'crear_pedido' } }));
  if (c.status >= 500) errores5xx.add(1);
  check(c, { 'pedido 202 o 409 (pedido en curso)': (x) => x.status === 202 || x.status === 409 });
  if (c.status !== 202) return;
  const p = http.post(`${URL_GW}/pedidos/${c.json('id')}/pagar`, null, Object.assign(json(token, { 'idempotency-key': uuidv4() }), { tags: { nombre: 'pagar' } }));
  if (p.status >= 500) errores5xx.add(1);
  check(p, { 'pago 202': (x) => x.status === 202 });
}
