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

export const ESTADOS = {
  PENDIENTE_PAGO: ['Pendiente de pago', 'aviso'],
  CONFIRMADO: ['Confirmado', 'ok'],
  EN_PREPARACION: ['En preparación', 'aviso'],
  LISTO: ['¡Listo para recoger!', 'ok'],
  ENTREGADO: ['Entregado', 'neutro'],
  CANCELADO: ['Cancelado', 'mal'],
  EXPIRADO: ['Expirado', 'mal'],
};
