import { NavLink } from 'react-router-dom';

// Cascarón común: barra superior con marca, navegación entre pantallas y zona de usuario.
export default function Marco({ titulo, usuario, onSalir, angosto, children }) {
  return (
    <div className="cascaron">
      <a className="saltar" href="#principal">Saltar al contenido</a>
      <header className="barra-top">
        <span className="marca">
          <span className="punto" aria-hidden="true" />
          SIPEC <small>{titulo}</small>
        </span>
        <nav className="nav" aria-label="Pantallas">
          <NavLink to="/comensal" className={({ isActive }) => (isActive ? 'activo' : '')}>Comensal</NavLink>
          <NavLink to="/cocina" className={({ isActive }) => (isActive ? 'activo' : '')}>Cocina</NavLink>
          <NavLink to="/admin" className={({ isActive }) => (isActive ? 'activo' : '')}>Administración</NavLink>
        </nav>
        {usuario && (
          <span className="usuario-top">
            {usuario.nombre}
            <button className="btn chico" type="button" onClick={onSalir}>Salir</button>
          </span>
        )}
      </header>
      <main id="principal" className={`contenido${angosto ? ' angosto' : ''}`}>{children}</main>
    </div>
  );
}
