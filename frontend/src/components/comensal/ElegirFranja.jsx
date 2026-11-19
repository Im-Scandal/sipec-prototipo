import { hora } from '../../lib/api.js';

// Selector de hora de recogida. Solo muestra las franjas con cupo; las llenas se
// resumen en una línea para no llenar la pantalla de opciones que no se pueden usar.
export default function ElegirFranja({ franjas, sugerida, elegida, onElegir }) {
  const conCupo = franjas.filter((f) => f.disponibles > 0);
  const llenas = franjas.length - conCupo.length;

  return (
    <section className="paso" aria-labelledby="franja-titulo">
      <header className="paso-cabeza">
        <h2 id="franja-titulo">¿A qué hora recoges?</h2>
        <p className="muted">Franjas de 15 minutos. Te sugerimos la más cercana con cupo.</p>
      </header>

      {conCupo.length === 0 && <p className="aviso-caja aviso">Ya no hay franjas con cupo hoy.</p>}

      <div className="franjas" role="radiogroup" aria-labelledby="franja-titulo">
        {conCupo.map((f) => {
          const sel = f.id === elegida;
          const ocupacion = 1 - f.disponibles / (f.cupoMax || f.disponibles);
          const pocos = f.disponibles <= 5;
          return (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={sel}
              className={`franja${sel ? ' sel' : ''}`}
              onClick={() => onElegir(f.id)}
            >
              <span className="franja-hora">{hora(f.inicio)}</span>
              <span className="franja-fin">hasta {hora(f.fin)}</span>
              <span className="franja-medidor" aria-hidden="true">
                <span style={{ width: `${Math.round(ocupacion * 100)}%` }} />
              </span>
              <span className={`franja-cupo${pocos ? ' pocos' : ''}`}>
                {f.disponibles} {f.disponibles === 1 ? 'cupo' : 'cupos'}
              </span>
              {f.id === sugerida && <span className="franja-sugerida">Sugerida</span>}
            </button>
          );
        })}
      </div>

      {llenas > 0 && (
        <p className="tenue franjas-llenas">
          {llenas} {llenas === 1 ? 'franja ya no tiene' : 'franjas ya no tienen'} cupo.
        </p>
      )}
    </section>
  );
}
