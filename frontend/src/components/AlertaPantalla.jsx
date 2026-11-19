import { useEffect, useRef } from 'react';

// Ícono grande de la alerta según su tono.
function Icono({ tono }) {
  const comun = { width: 84, height: 84, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (tono === 'mal' || tono === 'aviso') {
    return (
      <svg {...comun} strokeWidth="1.6">
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" fill="currentColor" stroke="none" />
        <path d="M12 9v4.5M12 17.2v.1" stroke="var(--alerta-fondo)" strokeWidth="2.6" />
      </svg>
    );
  }
  if (tono === 'nuevo') {
    return (
      <svg {...comun} strokeWidth="2">
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
      </svg>
    );
  }
  return (
    <svg {...comun} strokeWidth="3.2">
      <path d="M4.5 12.5 9.5 17.5 19.5 6.5" />
    </svg>
  );
}

// Alerta modal que cubre la pantalla (pedido nuevo, pedido cancelado, resultado de una acción,
// o una confirmación). Reemplaza a los popups del navegador (alert/confirm): no se usan.
// `alerta` = { tono: 'ok' | 'nuevo' | 'mal' | 'aviso', titulo, mensaje, boton, autocierreMs, acciones } o null.
// `acciones` = [{ texto, principal, alHacer }]: botones propios; cualquiera cierra la alerta.
// `pendientes` es cuántas alertas más hay en cola detrás de esta.
export default function AlertaPantalla({ alerta, pendientes = 0, onCerrar }) {
  const ref = useRef(null);

  useEffect(() => {
    const d = ref.current;
    if (alerta && !d.open) d.showModal();
    if (!alerta && d.open) d.close();
  }, [alerta]);

  // Las alertas informativas se cierran solas; las de error esperan al usuario.
  useEffect(() => {
    if (!alerta?.autocierreMs) return undefined;
    const t = setTimeout(onCerrar, alerta.autocierreMs);
    return () => clearTimeout(t);
  }, [alerta, onCerrar]);

  const tono = alerta?.tono || 'ok';
  const acciones = alerta?.acciones || [{ texto: alerta?.boton || 'Entendido', principal: true }];
  function elegir(accion) {
    onCerrar();
    if (accion.alHacer) accion.alHacer();
  }
  return (
    <dialog
      ref={ref}
      className={`alerta alerta-${tono}`}
      onCancel={(e) => { e.preventDefault(); onCerrar(); }}
      aria-labelledby="alerta-titulo"
      aria-describedby="alerta-mensaje"
    >
      {alerta && (
        <>
          <button className="alerta-x" type="button" onClick={onCerrar} aria-label="Cerrar">×</button>
          <div className="alerta-arriba"><Icono tono={tono} /></div>
          <div className="alerta-abajo">
            <h2 id="alerta-titulo">{alerta.titulo}</h2>
            {alerta.mensaje && <p id="alerta-mensaje">{alerta.mensaje}</p>}
            <div className="alerta-acciones">
              {acciones.map((a, i) => (
                <button
                  key={a.texto}
                  className={`alerta-boton${a.principal ? '' : ' secundario'}`}
                  type="button"
                  onClick={() => elegir(a)}
                  autoFocus={i === 0}
                >
                  {a.texto}
                </button>
              ))}
            </div>
            {pendientes > 0 && <span className="alerta-cola">{pendientes} aviso{pendientes === 1 ? '' : 's'} más</span>}
          </div>
        </>
      )}
    </dialog>
  );
}
