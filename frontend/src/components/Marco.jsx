import { useEffect } from 'react';
import { Link } from 'react-router-dom';

// Iniciales para la foto de perfil cuando el usuario no tiene imagen ("Cocina Central" → "CC").
function iniciales(nombre = '') {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';
}

function IconoSalir() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

// Cascarón común: logo a la izquierda y, a la derecha, el perfil con su botón de salir.
// `pantalla` ocupa todo el ancho y alto de la ventana (lo usa la Pantalla de Cocina).
// `titulo` queda como título de la pestaña del navegador.
// `nav` = [{ texto, activo, onClick }]: accesos propios de la pantalla (p. ej. «Mis pedidos»).
// `ancho` usa un contenedor más amplio que el normal; `claro` pone la página en fondo blanco.
export default function Marco({ titulo, usuario, onSalir, angosto, pantalla, ancho, claro, nav, children }) {
  useEffect(() => {
    if (titulo) document.title = `SIPEC · ${titulo}`;
  }, [titulo]);
  return (
    <div className={`cascaron${pantalla ? ' pantalla' : ''}${claro ? ' claro' : ''}`}>
      <a className="saltar" href="#principal">Saltar al contenido</a>
      <header className="barra-top">
        <Link to="/" className="marca" aria-label="SIPEC, ir al inicio">
          <span className="punto" aria-hidden="true" />
          SIPEC
        </Link>
        {nav && (
          <nav className="nav-pantalla" aria-label="Secciones">
            {nav.map((n) => (
              <button
                key={n.texto}
                type="button"
                className={n.activo ? 'activo' : ''}
                aria-current={n.activo ? 'page' : undefined}
                onClick={n.onClick}
              >
                {n.texto}
              </button>
            ))}
          </nav>
        )}
        {usuario && (
          <div className="perfil">
            <span className="perfil-nombre">{usuario.nombre}</span>
            <span className="perfil-foto" aria-hidden="true">{iniciales(usuario.nombre)}</span>
            <button className="perfil-salir" type="button" onClick={onSalir} aria-label="Cerrar sesión" title="Cerrar sesión">
              <IconoSalir />
            </button>
          </div>
        )}
      </header>
      <main id="principal" className={`contenido${angosto ? ' angosto' : ''}${pantalla ? ' amplio' : ''}${ancho ? ' ancho' : ''}`}>{children}</main>
    </div>
  );
}
