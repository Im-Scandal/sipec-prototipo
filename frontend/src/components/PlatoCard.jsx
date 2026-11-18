import { useState } from 'react';
import { pesos } from '../lib/api.js';
import { detallePlato } from '../lib/platos.js';

// Tarjeta de un plato del menú: foto, nombre, descripción, precio y contador.
// El producto viene del backend; detallePlato() solo añade la foto y la etiqueta.
export default function PlatoCard({ producto, cantidad, onCambiar }) {
  const { img, etiqueta, emoji } = detallePlato(producto.id);
  const [sinFoto, setSinFoto] = useState(false);

  return (
    <article className={`plato ${cantidad ? 'elegido' : ''}`}>
      <div className="plato-foto">
        {img && !sinFoto ? (
          <img
            src={img}
            alt={producto.nombre}
            loading="lazy"
            width="640"
            height="480"
            onError={() => setSinFoto(true)}
          />
        ) : (
          <span className="plato-emoji" aria-hidden="true">{emoji}</span>
        )}
        {etiqueta && <span className="plato-etiqueta">{etiqueta}</span>}
        {cantidad > 0 && <span className="plato-cuenta" aria-hidden="true">{cantidad}</span>}
      </div>

      <div className="plato-cuerpo">
        <div className="plato-titulo">
          <h3>{producto.nombre}</h3>
          <span className="plato-precio">{pesos(producto.precio)}</span>
        </div>
        <p className="plato-desc">{producto.descripcion}</p>

        <div className="plato-accion">
          <div className="contador">
            <button
              className="btn chico"
              type="button"
              onClick={() => onCambiar(producto.id, -1)}
              disabled={!cantidad}
              aria-label={`Quitar ${producto.nombre}`}
            >
              −
            </button>
            <b aria-live="polite">{cantidad || 0}</b>
            <button
              className="btn chico"
              type="button"
              onClick={() => onCambiar(producto.id, 1)}
              aria-label={`Agregar ${producto.nombre}`}
            >
              +
            </button>
          </div>
          {!cantidad && (
            <button className="btn primario chico" type="button" onClick={() => onCambiar(producto.id, 1)}>
              Agregar
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
