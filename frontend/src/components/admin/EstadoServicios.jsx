import { hora } from '../../lib/api.js';
import IconoEstado from './IconoEstado.jsx';
import { CIRCUITO, EVENTO_CIRCUITO, estadoInstancia, estadoServicio, seg } from './estado.js';

// Lista desplegable de servicios (estilo página de estado): cada servicio muestra
// su estado y, al abrirlo, sus instancias con el último latido.
export default function EstadoServicios({ instancias, circuito, onPasarela }) {
  const servicios = Object.keys(instancias).sort();
  return (
    <div className="servicios">
      {servicios.map((nombre) => {
        const lista = instancias[nombre];
        const estado = estadoServicio(lista);
        return (
          <details className="servicio" key={nombre} open={estado.tono !== 'ok'}>
            <summary>
              <IconoEstado tono={estado.tono} />
              <span className="servicio-nombre">{nombre}</span>
              <span className="tenue">{lista.length} {lista.length === 1 ? 'instancia' : 'instancias'}</span>
              <span className={`servicio-texto ${estado.tono}`}>{estado.texto}</span>
            </summary>
            <ol className="linea">
              {lista.map((i) => {
                const e = estadoInstancia(i);
                return (
                  <li key={i.instancia} className={e.tono}>
                    <span className="linea-hora">{seg(i.ultimoLatidoHaceMs)} s</span>
                    <span className="linea-texto">
                      <span className="mono">{i.instancia}</span>
                      <span className={`linea-estado ${e.tono}`}>{e.texto}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </details>
        );
      })}
      <Pasarela circuito={circuito} onPasarela={onPasarela} />
    </div>
  );
}

// La pasarela externa se muestra como un servicio más, con el historial del circuit breaker.
function Pasarela({ circuito, onPasarela }) {
  const c = CIRCUITO[circuito.estado] || CIRCUITO.DESCONOCIDO;
  const historial = [...(circuito.historial || [])].reverse().slice(0, 6);
  return (
    <details className="servicio" open={c.tono !== 'ok'}>
      <summary>
        <IconoEstado tono={c.tono} />
        <span className="servicio-nombre sin-mayuscula">Pasarela de pagos</span>
        <span className="tenue">circuito {c.texto.toLowerCase()}</span>
        <span className={`servicio-texto ${c.tono}`}>{c.tono === 'ok' ? 'Disponible' : c.texto}</span>
      </summary>
      <div className="servicio-detalle">
        <p className="muted">
          {c.detalle}{circuito.abiertoHaceMs != null ? ` Abierto hace ${seg(circuito.abiertoHaceMs)} s.` : ''}
        </p>
        {historial.length > 0 && (
          <ol className="linea">
            {historial.map((h) => {
              const e = EVENTO_CIRCUITO[h.tipo] || { tono: 'neutro', texto: h.tipo };
              return (
                <li key={h.t + h.tipo} className={e.tono}>
                  <span className="linea-hora">{hora(h.t)}</span>
                  <span className="linea-texto">
                    <span className={`linea-estado ${e.tono}`}>{e.texto}</span>
                    {h.abiertoMs != null && <span className="tenue">estuvo abierto {seg(h.abiertoMs)} s</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        <div className="servicio-acciones">
          <button className="btn peligro chico" type="button" onClick={() => onPasarela('caida')}>Simular pasarela caída</button>
          <button className="btn chico" type="button" onClick={() => onPasarela('normal')}>Restablecer pasarela</button>
        </div>
      </div>
    </details>
  );
}
