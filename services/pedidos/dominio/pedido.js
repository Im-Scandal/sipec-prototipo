// Dominio del pedido: estados, transiciones válidas y cálculo del total (C1).
// No depende de ningún framework ni de la infraestructura.

const ESTADOS = Object.freeze({
  PENDIENTE_PAGO: 'PENDIENTE_PAGO',
  CONFIRMADO: 'CONFIRMADO',
  EN_PREPARACION: 'EN_PREPARACION',
  LISTO: 'LISTO',
  ENTREGADO: 'ENTREGADO',
  CANCELADO: 'CANCELADO',
  EXPIRADO: 'EXPIRADO',
});

const TRANSICIONES = {
  PENDIENTE_PAGO: ['CONFIRMADO', 'CANCELADO', 'EXPIRADO'],
  CONFIRMADO: ['EN_PREPARACION', 'CANCELADO'],
  EN_PREPARACION: ['LISTO', 'CANCELADO'],
  LISTO: ['ENTREGADO'],
  ENTREGADO: [],
  CANCELADO: [],
  EXPIRADO: [],
};

function puedeTransitar(desde, hacia) {
  return (TRANSICIONES[desde] || []).includes(hacia);
}

// Regla de cancelación (ESC-10 y ESC-12):
// - el comensal puede cancelar mientras el pedido no haya entrado a preparación;
// - la cocina puede cancelar (p. ej. por producto agotado) hasta que el pedido esté listo.
function validarCancelacion(pedido, rol) {
  if (rol === 'cliente') {
    if (pedido.estado === ESTADOS.EN_PREPARACION || pedido.estado === ESTADOS.LISTO) {
      return 'El pedido ya está en preparación y no se puede cancelar desde la aplicación. Acércate al mostrador.';
    }
    if (![ESTADOS.PENDIENTE_PAGO, ESTADOS.CONFIRMADO].includes(pedido.estado)) return `No se puede cancelar un pedido ${pedido.estado}.`;
    return null;
  }
  if (rol === 'cocina' || rol === 'administrador') {
    if (![ESTADOS.CONFIRMADO, ESTADOS.EN_PREPARACION].includes(pedido.estado)) return `No se puede cancelar un pedido ${pedido.estado}.`;
    return null;
  }
  return 'Rol no autorizado para cancelar.';
}

// C1: el total siempre se calcula en el servidor con los precios que entrega Catálogo.
function calcularTotal(lineas) {
  return lineas.reduce((suma, l) => suma + l.precioUnitario * l.cantidad, 0);
}

function validarItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 10) return 'El pedido debe tener entre 1 y 10 productos.';
  for (const it of items) {
    const n = Number(it.cantidad);
    if (!it.productoId || !Number.isInteger(n) || n < 1 || n > 10) return 'Cada producto necesita productoId y una cantidad entre 1 y 10.';
  }
  return null;
}

module.exports = { ESTADOS, puedeTransitar, validarCancelacion, calcularTotal, validarItems };
