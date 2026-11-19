import { EstadoPedido } from '../ui.jsx';
import { hora, pesos } from '../../lib/api.js';
import MiniPlato from './MiniPlato.jsx';

const fecha = (f) =>
  new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short' }).format(new Date(f));

// Historial del comensal: cada pedido muestra las fotos y los nombres de lo que pidió.
export default function ListaPedidos({ pedidos, onAbrir, onNuevo }) {
  return (
    <section className="paso" aria-labelledby="mis-pedidos-titulo">
      <header className="paso-cabeza">
        <h2 id="mis-pedidos-titulo">Mis pedidos</h2>
        <p className="muted">Toca un pedido para ver su estado y tu código de recogida.</p>
      </header>

      {pedidos.length === 0 && (
        <div className="vacio">
          <p>Aún no tienes pedidos.</p>
          <button className="btn primario" type="button" onClick={onNuevo}>Ver el menú</button>
        </div>
      )}

      <ul className="lista-pedidos">
        {pedidos.map((p) => (
          <li key={p.id}>
            <button type="button" className="pedido-fila" onClick={() => onAbrir(p.id)}>
              <span className="pedido-fotos">
                {p.lineas.slice(0, 3).map((l) => <MiniPlato key={l.productoId} productoId={l.productoId} tamano={48} />)}
              </span>
              <span className="pedido-info">
                <strong>{p.lineas.map((l) => `${l.cantidad}× ${l.nombre}`).join(', ')}</strong>
                <span className="tenue">
                  Pedido #{p.numero} · {fecha(p.creado)} · recoge {hora(p.franja.inicio)}
                </span>
              </span>
              <span className="pedido-lado">
                <span className="pedido-total">{pesos(p.total)}</span>
                <EstadoPedido estado={p.estado} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
