import { hora } from '../../lib/api.js';
import { NIVEL_ALERTA } from './estado.js';

// Línea de tiempo de alertas del gateway (registro, caída y retiro de instancias, circuito).
export function LineaEventos({ alertas }) {
  if (alertas.length === 0) return <p className="muted">Sin eventos por ahora.</p>;
  return (
    <ol className="linea eventos">
      {alertas.map((a, i) => {
        const tono = NIVEL_ALERTA[a.nivel] || 'neutro';
        return (
          <li key={`${a.t}-${i}`} className={tono}>
            <span className="linea-hora">{hora(a.t)}</span>
            <span className="linea-texto">
              <strong className={tono === 'ok' ? '' : `linea-estado ${tono}`}>{a.detalle}</strong>
              <span className="tenue">{a.servicio}{a.tipo ? ` · ${a.tipo.toLowerCase().replaceAll('_', ' ')}` : ''}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// Solicitudes rechazadas por el gateway (token inválido, rol sin permiso, acceso a recurso ajeno).
export function Rechazos({ rechazos }) {
  if (rechazos.length === 0) return <p className="muted">Sin rechazos recientes.</p>;
  return (
    <ul className="rechazos">
      {rechazos.map((r, i) => (
        <li key={`${r.t}-${i}`}>
          <span className="rechazo-codigo">{r.estado}</span>
          <span className="rechazo-texto">
            <strong>{r.motivo}</strong>
            <span className="tenue mono">{r.metodo} {r.ruta}</span>
          </span>
          <span className="linea-hora">{hora(r.t)}</span>
        </li>
      ))}
    </ul>
  );
}
