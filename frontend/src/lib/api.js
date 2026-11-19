// Cliente de la API de SIPEC para la interfaz React. Misma forma que web/api.js.
const API = '/api/v1';

export async function api(metodo, ruta, { token, cuerpo, cabeceras = {} } = {}) {
  const r = await fetch(API + ruta, {
    method: metodo,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...cabeceras,
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos = null;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    datos = texto;
  }
  return { estado: r.status, ok: r.ok, datos, instancia: r.headers.get('x-atendido-por') };
}

export const nuevaClave = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const pesos = (n) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);

export const hora = (f) =>
  new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(f));

// Tiempo transcurrido desde `f` en formato corto para la cocina: "ahora", "4 min", "1 h 05".
export function hace(f, ahora = Date.now()) {
  const ms = Math.max(0, ahora - new Date(f).getTime());
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${String(min % 60).padStart(2, '0')}`;
}

export const ESTADOS = {
  PENDIENTE_PAGO: ['Pendiente de pago', 'aviso'],
  CONFIRMADO: ['Confirmado', 'ok'],
  EN_PREPARACION: ['En preparación', 'aviso'],
  LISTO: ['¡Listo para recoger!', 'ok'],
  ENTREGADO: ['Entregado', 'neutro'],
  CANCELADO: ['Cancelado', 'mal'],
  EXPIRADO: ['Expirado', 'mal'],
};
