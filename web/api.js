// Cliente mínimo de la API de SIPEC para las aplicaciones web.
const API = '/api/v1';

const sesion = {
  get(clave) {
    try { return JSON.parse(sessionStorage.getItem(clave)); } catch { return null; }
  },
  set(clave, valor) {
    try { sessionStorage.setItem(clave, JSON.stringify(valor)); } catch { /* sin almacenamiento */ }
  },
  borrar(clave) {
    try { sessionStorage.removeItem(clave); } catch { /* sin almacenamiento */ }
  },
};

async function api(metodo, ruta, { token, cuerpo, cabeceras = {} } = {}) {
  const r = await fetch(API + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...cabeceras },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { datos = texto; }
  return { estado: r.status, ok: r.ok, datos };
}

const nuevaClave = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const pesos = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);
const hora = (f) => new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(f));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ESTADOS = {
  PENDIENTE_PAGO: ['Pendiente de pago', 'aviso'],
  CONFIRMADO: ['Confirmado', 'ok'],
  EN_PREPARACION: ['En preparación', 'aviso'],
  LISTO: ['¡Listo para recoger!', 'ok'],
  ENTREGADO: ['Entregado', ''],
  CANCELADO: ['Cancelado', 'mal'],
  EXPIRADO: ['Expirado', 'mal'],
};
const etiquetaEstado = (e) => `<span class="etiqueta ${(ESTADOS[e] || [e, ''])[1]}">${esc((ESTADOS[e] || [e])[0])}</span>`;
