import { Link } from 'react-router-dom';
import Marco from '../components/Marco.jsx';

const ACCESOS = [
  {
    a: '/comensal',
    titulo: 'App Comensal',
    desc: 'Arma tu pedido, elige la hora de recogida, paga y sigue su estado en vivo. Recoges con un código QR.',
    quien: 'ana@uan.edu.co · luis@uan.edu.co',
  },
  {
    a: '/cocina',
    titulo: 'Pantalla de Cocina',
    desc: 'Cola por franja horaria, preparación con un toque, cancelación por agotado y entrega validando el QR.',
    quien: 'cocina@uan.edu.co',
  },
  {
    a: '/admin',
    titulo: 'Administración',
    desc: 'Monitoreo en vivo de instancias y de la pasarela, alertas, y gestión de cupos y hora pico.',
    quien: 'admin@uan.edu.co',
  },
];

export default function Inicio() {
  return (
    <Marco titulo="Cafetería universitaria" ancho>
      <section className="hero-inicio">
        <div className="hero-inicio-texto">
          <p className="chip">Prototipo · Grupo 3</p>
          <h1>Pedidos de cafetería, sin filas y siempre disponibles.</h1>
          <p className="muted">
            Tres interfaces sobre la misma arquitectura de microservicios: comensal, cocina y administración.
            Clave de todos los usuarios de prueba: <strong>sipec123</strong>.
          </p>
        </div>
        <div className="hero-inicio-fotos" aria-hidden="true">
          <img src="/img/platos/ejecutivo.jpg" alt="" width="640" height="480" />
          <img src="/img/platos/jugo.jpg" alt="" width="640" height="480" />
          <img src="/img/platos/vegetariano.jpg" alt="" width="640" height="480" />
          <img src="/img/platos/sopa.jpg" alt="" width="640" height="480" />
        </div>
      </section>

      <div className="accesos">
        {ACCESOS.map((x) => (
          <Link key={x.a} to={x.a} className="acceso">
            <span className="acceso-cabeza">
              <h2>{x.titulo}</h2>
              <span className="acceso-flecha" aria-hidden="true">→</span>
            </span>
            <p className="muted">{x.desc}</p>
            <p className="tenue mono">{x.quien}</p>
          </Link>
        ))}
      </div>
    </Marco>
  );
}
