import { useState } from 'react';
import TicketCocina from './TicketCocina.jsx';

// Columnas del tablero. Los cancelados recientes van al final de "Por preparar"
// para que la cocina sepa qué no debe preparar.
export const COLUMNAS = [
  { id: 'nuevo', titulo: 'Por preparar', estado: 'CONFIRMADO', incluye: ['CANCELADO', 'CONFIRMADO'], vacio: 'Sin pedidos nuevos.' },
  { id: 'proceso', titulo: 'En preparación', estado: 'EN_PREPARACION', incluye: ['EN_PREPARACION'], vacio: 'Nada en preparación.' },
  { id: 'listo', titulo: 'Listos para entregar', estado: 'LISTO', incluye: ['LISTO'], vacio: 'Nada esperando recogida.' },
];
const ORDEN = COLUMNAS.map((c) => c.estado);

// Solo se puede soltar un ticket en una columna posterior a la suya (el flujo no retrocede).
export function puedeSoltar(p, estadoDestino) {
  return !!p && ORDEN.indexOf(estadoDestino) > ORDEN.indexOf(p.estado);
}

// Prioridad: la recogida más cercana y, en la misma franja, el que lleva más tiempo
// esperando. Los cancelados van al final: solo son un recordatorio de no prepararlos.
function ordenarPorPrioridad(lista) {
  const t = (f) => new Date(f).getTime();
  return [...lista].sort((a, b) =>
    (a.estado === 'CANCELADO') - (b.estado === 'CANCELADO')
    || t(a.franjaInicio) - t(b.franjaInicio)
    || t(a.actualizado) - t(b.actualizado));
}

export default function TableroCocina({ pedidos, ahora, agotados, onAvanzar, onMover, onSinStock, onCancelar }) {
  const [arrastrado, setArrastrado] = useState(null);
  const [sobre, setSobre] = useState(null);

  function soltar(e, columna) {
    e.preventDefault();
    setSobre(null);
    if (puedeSoltar(arrastrado, columna.estado)) onMover(arrastrado, columna.estado);
    setArrastrado(null);
  }

  return (
    <div className="kanban">
      {COLUMNAS.map((c) => {
        const lista = ordenarPorPrioridad(pedidos.filter((p) => c.incluye.includes(p.estado)));
        const valida = puedeSoltar(arrastrado, c.estado);
        const clases = ['kanban-col', c.id, arrastrado && valida ? 'destino' : '', sobre === c.id && valida ? 'sobre' : ''];
        return (
          <section
            className={clases.filter(Boolean).join(' ')}
            key={c.id}
            aria-label={c.titulo}
            onDragOver={(e) => { if (valida) { e.preventDefault(); setSobre(c.id); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSobre(null); }}
            onDrop={(e) => soltar(e, c)}
          >
            <h3 className="kanban-cabeza">
              <span>{c.titulo}</span>
              <span className="kanban-cuenta">{lista.filter((p) => p.estado !== 'CANCELADO').length}</span>
            </h3>
            <div className="kanban-lista">
              {lista.length === 0 && <p className="kanban-vacio">{c.vacio}</p>}
              {lista.map((p) => (
                <TicketCocina
                  key={p.pedidoId}
                  p={p}
                  ahora={ahora}
                  onAvanzar={onAvanzar}
                  agotados={agotados}
                  onSinStock={onSinStock}
                  onCancelar={onCancelar}
                  onArrastrar={setArrastrado}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
