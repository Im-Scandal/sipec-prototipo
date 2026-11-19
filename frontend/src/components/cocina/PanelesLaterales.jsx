import { detallePlato } from '../../lib/platos.js';

// Entrega con el código QR del comensal: se escanea (el lector escribe y envía Enter)
// o se pega a mano.
export function PanelEntrega({ codigo, onCambiar, onEntregar }) {
  function enviar(e) {
    e.preventDefault();
    onEntregar();
  }
  return (
    <section className="lateral-seccion" aria-labelledby="entrega-titulo">
      <h2 id="entrega-titulo">Entregar pedido</h2>
      <form className="entrega" onSubmit={enviar}>
        <label className="entrega-campo">
          <IconoQr />
          <input
            value={codigo}
            onChange={(e) => onCambiar(e.target.value)}
            placeholder="Escanea o pega el código"
            aria-label="Código de recogida del comensal"
            autoComplete="off"
            spellCheck="false"
          />
        </label>
        <button className="entrega-boton" type="submit" disabled={!codigo.trim()}>Entregar</button>
      </form>
      <p className="entrega-pista">Cada código se valida y solo sirve una vez.</p>
    </section>
  );
}

const STOCK_BAJO = 20;

// Disponibilidad de productos: la cocina puede retirarlos del menú o reponerlos.
export function PanelProductos({ productos, onAgotar }) {
  const disponibles = productos.filter((p) => p.disponible).length;
  return (
    <section className="lateral-seccion" aria-labelledby="productos-titulo">
      <div className="lateral-titulo">
        <h2 id="productos-titulo">Productos</h2>
        <span className="tenue">{disponibles} de {productos.length} disponibles</span>
      </div>
      <ul className="lista-prod">
        {productos.map((p) => {
          const { img, emoji } = detallePlato(p.id);
          const bajo = p.disponible && p.stock < STOCK_BAJO;
          return (
            <li className={`item-prod ${p.disponible ? '' : 'agotado'}`} key={p.id}>
              <div className="prod-mini" aria-hidden="true">
                {img ? <img src={img} alt="" loading="lazy" width="44" height="44" /> : <span>{emoji}</span>}
              </div>
              <div className="prod-info">
                <span className="prod-nombre" title={p.nombre}>{p.nombre}</span>
                <span className={`prod-stock ${!p.disponible ? 'mal' : bajo ? 'aviso' : 'ok'}`}>
                  {p.disponible ? `${p.stock} disponibles` : 'Agotado'}
                </span>
              </div>
              {p.disponible
                ? <button className="prod-accion" type="button" onClick={() => onAgotar(p.id, true)}>Agotar</button>
                : <button className="prod-accion reponer" type="button" onClick={() => onAgotar(p.id, false)}>Reponer</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function IconoQr() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3" />
    </svg>
  );
}
