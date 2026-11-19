import { pesos } from '../../lib/api.js';
import MiniPlato from './MiniPlato.jsx';

// Resumen del carrito con la hora elegida y el botón para confirmar y pagar.
// En escritorio queda fijo a la derecha del selector de hora.
export default function ResumenPedido({ lineas, total, franja, onConfirmar, onVolver }) {
  return (
    <aside className="resumen" aria-labelledby="resumen-titulo">
      <h2 id="resumen-titulo">Tu pedido</h2>
      <ul className="resumen-lineas">
        {lineas.map((l) => (
          <li key={l.p.id}>
            <MiniPlato productoId={l.p.id} />
            <span className="resumen-plato">
              <strong>{l.p.nombre}</strong>
              <span className="tenue">{l.n} × {pesos(l.p.precio)}</span>
            </span>
            <span className="resumen-precio">{pesos(l.p.precio * l.n)}</span>
          </li>
        ))}
      </ul>

      <dl className="resumen-datos">
        <div><dt>Recoges</dt><dd>{franja ? franja.etiqueta : 'Elige una hora'}</dd></div>
        <div className="resumen-total"><dt>Total</dt><dd>{pesos(total)}</dd></div>
      </dl>
      <p className="tenue">El total final lo calcula el sistema con los precios vigentes.</p>

      <button className="btn primario bloque" type="button" disabled={!franja} onClick={onConfirmar}>
        Confirmar y pagar {pesos(total)}
      </button>
      <button className="btn-texto" type="button" onClick={onVolver}>← Volver al menú</button>
    </aside>
  );
}
