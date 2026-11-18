// Enriquecimiento visual del menú: mapea cada producto del backend (por id) a su
// foto y una etiqueta corta. El backend es la fuente de la verdad para nombre,
// precio y stock; esto solo añade imagen y matices para la interfaz.
// Las fotos las sirve el gateway desde /img/platos (web/img/platos).

const PLATOS = {
  'p-ejecutivo': { img: '/img/platos/ejecutivo.jpg', etiqueta: 'El más pedido', emoji: '🍛' },
  'p-vegetariano': { img: '/img/platos/vegetariano.jpg', etiqueta: 'Sin carne', emoji: '🥗' },
  'p-ensalada': { img: '/img/platos/ensalada.jpg', etiqueta: 'Ligero', emoji: '🥬' },
  'p-sopa': { img: '/img/platos/sopa.jpg', etiqueta: 'Caliente', emoji: '🍲' },
  'p-jugo': { img: '/img/platos/jugo.jpg', etiqueta: 'Fresco', emoji: '🧃' },
};

const POR_DEFECTO = { img: null, etiqueta: null, emoji: '🍽️' };

// Devuelve el detalle visual de un producto por su id (o un genérico si no lo conocemos).
export function detallePlato(id) {
  return PLATOS[id] || POR_DEFECTO;
}
