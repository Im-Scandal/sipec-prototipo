import { detallePlato } from '../../lib/platos.js';

// Foto pequeña y cuadrada de un plato (o su emoji si no hay foto).
export default function MiniPlato({ productoId, tamano = 44 }) {
  const { img, emoji } = detallePlato(productoId);
  return (
    <span className="mini-plato" style={{ width: tamano, height: tamano }} aria-hidden="true">
      {img ? <img src={img} alt="" loading="lazy" width={tamano} height={tamano} /> : emoji}
    </span>
  );
}
