// Reglas para traducir el monitor del gateway a estados de la interfaz.
// tono: 'ok' (disponible), 'aviso' (degradado), 'mal' (caído / retirado), 'neutro'.

export const seg = (ms) => Math.round(ms / 1000);

export const CIRCUITO = {
  CERRADO: { tono: 'ok', texto: 'Cerrado', detalle: 'La pasarela responde con normalidad.' },
  SEMIABIERTO: { tono: 'aviso', texto: 'Semiabierto', detalle: 'Probando una llamada tras la caída.' },
  ABIERTO: { tono: 'mal', texto: 'Abierto', detalle: 'Pasarela caída: los pagos se derivan a caja.' },
  DESCONOCIDO: { tono: 'neutro', texto: 'Desconocido', detalle: 'El servicio de Pagos no respondió.' },
};

export const EVENTO_CIRCUITO = {
  CIRCUITO_ABIERTO: { tono: 'mal', texto: 'Circuito abierto' },
  CIRCUITO_SEMIABIERTO: { tono: 'aviso', texto: 'Circuito semiabierto' },
  CIRCUITO_CERRADO: { tono: 'ok', texto: 'Circuito cerrado' },
};

export const NIVEL_ALERTA = { critica: 'mal', aviso: 'aviso', info: 'ok' };

// Estado de una instancia según el heartbeat (retirada a los 15 s sin latido).
export function estadoInstancia(i) {
  if (i.retirada) return { tono: 'mal', texto: 'Retirada' };
  if (!i.sano) return { tono: 'aviso', texto: 'No responde' };
  return { tono: 'ok', texto: 'Disponible' };
}

// Un servicio está bien si todas sus instancias lo están; caído si ninguna responde.
export function estadoServicio(lista) {
  const sanas = lista.filter((i) => i.sano && !i.retirada).length;
  if (sanas === lista.length) return { tono: 'ok', texto: 'Disponible' };
  if (sanas === 0) return { tono: 'mal', texto: 'Caído' };
  return { tono: 'aviso', texto: 'Degradado' };
}

// Lista de incidencias activas para el titular del panel.
export function incidencias(instancias, circuito) {
  const lista = [];
  for (const grupo of Object.values(instancias)) {
    for (const i of grupo) {
      if (i.retirada) lista.push(`${i.instancia} retirada`);
      else if (!i.sano) lista.push(`${i.instancia} no responde`);
    }
  }
  if (circuito.estado === 'ABIERTO') lista.push('pasarela de pagos caída');
  return lista;
}
