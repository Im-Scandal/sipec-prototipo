import { hora, pesos } from '../../lib/api.js';

// Color de la barra según qué tan llena está la franja.
function nivelOcupacion(proporcion) {
  if (proporcion >= 1) return 'lleno';
  if (proporcion >= 0.7) return 'alto';
  return 'normal';
}

// Barras horizontales por franja: ocupación (pedidos activos sobre el cupo) o ventas.
// `medida` = 'ocupacion' | 'ventas'. Resalta la hora pico (franja con más pedidos activos).
export default function GraficoFranjas({ reporte, medida }) {
  if (reporte.length === 0) return <p className="muted">Sin datos todavía.</p>;
  const pico = reporte.reduce((a, b) => (b.activos > a.activos ? b : a), reporte[0]);
  const maxVentas = Math.max(...reporte.map((r) => r.ventas), 1);

  return (
    <ul className="grafico">
      {reporte.map((r) => {
        const esPico = r.franja === pico.franja && r.activos > 0;
        const proporcion = medida === 'ventas' ? r.ventas / maxVentas : r.activos / (r.cupo_max || 1);
        const ancho = `${Math.min(100, Math.round(proporcion * 100))}%`;
        const clase = medida === 'ventas' ? 'ventas' : nivelOcupacion(proporcion);
        const valor = medida === 'ventas' ? pesos(r.ventas) : `${r.activos}/${r.cupo_max}`;
        return (
          <li key={r.franja} className={esPico ? 'pico' : ''}>
            <span className="grafico-etq">{hora(r.inicio)}</span>
            <span className="grafico-pista" role="img" aria-label={`${hora(r.inicio)}: ${valor}`}>
              <span className={`grafico-barra ${clase}`} style={{ width: ancho }} />
            </span>
            <span className="grafico-valor">{valor}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function LeyendaOcupacion() {
  return (
    <p className="leyenda">
      <span><i className="normal" /> Con cupo</span>
      <span><i className="alto" /> Más del 70 %</span>
      <span><i className="lleno" /> Llena</span>
    </p>
  );
}
