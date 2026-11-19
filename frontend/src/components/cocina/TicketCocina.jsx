import { hace } from '../../lib/api.js';

const CINCO_MIN = 5 * 60000;

// Urgente: la recogida empieza en menos de 5 minutos (o ya empezó) y aún no está listo.
export function esUrgente(p, ahora) {
  return ['CONFIRMADO', 'EN_PREPARACION'].includes(p.estado) && new Date(p.franjaInicio).getTime() - ahora < CINCO_MIN;
}

function IconoReloj() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

// Ticket de la Pantalla de Cocina: cabecera del color del estado, platos y botones.
// Se puede arrastrar a otra columna para avanzarlo (mismo efecto que los botones).
export default function TicketCocina({ p, ahora, agotados, onAvanzar, onSinStock, onCancelar, onArrastrar }) {
  const cancelado = p.estado === 'CANCELADO';
  const urgente = esUrgente(p, ahora);
  const activo = ['CONFIRMADO', 'EN_PREPARACION'].includes(p.estado);
  // No se empieza a preparar un pedido que incluye un producto agotado.
  const faltante = p.estado === 'CONFIRMADO' ? p.lineas.find((l) => agotados.has(l.productoId)) : null;
  const arrastrable = activo && !faltante;
  const pastilla = cancelado ? 'Cancelado' : p.pagoEnCaja ? 'Paga en caja' : 'Pagado';

  return (
    <article
      className={`ticket ticket-${p.estado}${urgente ? ' urgente' : ''}`}
      draggable={arrastrable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', p.pedidoId);
        e.dataTransfer.effectAllowed = 'move';
        onArrastrar(p);
      }}
      onDragEnd={() => onArrastrar(null)}
    >
      <header className="ticket-cabeza">
        <div className="ticket-datos">
          <span className="ticket-franja"><IconoReloj /> {p.franja}</span>
          <strong className="ticket-num">Pedido #{p.numero}</strong>
          <span className="ticket-cliente">{p.usuarioNombre}</span>
        </div>
        <div className="ticket-lado">
          <span className="ticket-pastilla">{pastilla}</span>
          <span className="ticket-reloj" title="Tiempo en este estado">
            {urgente && <b className="ticket-urgente">Urgente · </b>}
            {hace(p.actualizado, ahora)}
          </span>
        </div>
      </header>

      <div className="ticket-cuerpo">
        <ul className="ticket-lineas">
          {p.lineas.map((l) => (
            <li key={l.productoId || l.nombre}>
              <span className="ticket-cant">{l.cantidad}x</span>
              <span className="ticket-plato">{l.nombre}</span>
              {activo && agotados.has(l.productoId) && <span className="ticket-agotado">Agotado</span>}
              {activo && !agotados.has(l.productoId) && (
                <button className="ticket-sinstock" type="button" onClick={() => onSinStock(p, l)}>
                  Sin stock
                </button>
              )}
            </li>
          ))}
        </ul>
        {cancelado && (
          <p className="ticket-nota">No preparar · {p.motivoCancelacion === 'AGOTADO' ? 'producto agotado' : 'cancelado por el comensal'}</p>
        )}
        {faltante && <p className="ticket-nota">No se puede preparar: {faltante.nombre} está agotado.</p>}
        <Acciones p={p} faltante={faltante} onAvanzar={onAvanzar} onCancelar={onCancelar} />
      </div>
    </article>
  );
}

// Dos botones fijos como en un KDS: el del paso actual se activa y el otro queda gris.
function Acciones({ p, faltante, onAvanzar, onCancelar }) {
  if (p.estado === 'LISTO') {
    return <div className="ticket-acciones"><span className="kds-btn suave ancho">Esperando al comensal</span></div>;
  }
  if (p.estado !== 'CONFIRMADO' && p.estado !== 'EN_PREPARACION') return null;
  const preparando = p.estado === 'EN_PREPARACION';
  if (faltante) {
    return (
      <div className="ticket-acciones">
        <button className="kds-btn peligro" type="button" onClick={() => onCancelar(p, faltante)}>Cancelar pedido</button>
        <button className="kds-btn apagado" type="button" disabled title={`${faltante.nombre} está agotado`}>Empezar</button>
      </div>
    );
  }
  return (
    <div className="ticket-acciones">
      <button
        className={`kds-btn ${preparando ? 'apagado' : 'fuerte'}`}
        type="button"
        disabled={preparando}
        onClick={() => onAvanzar(p.pedidoId, 'EN_PREPARACION')}
      >
        Empezar
      </button>
      <button
        className={`kds-btn ${preparando ? 'fuerte' : 'apagado'}`}
        type="button"
        disabled={!preparando}
        onClick={() => onAvanzar(p.pedidoId, 'LISTO')}
      >
        Listo
      </button>
    </div>
  );
}
