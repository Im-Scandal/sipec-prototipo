import { useCallback, useEffect, useState } from 'react';
import Marco from '../components/Marco.jsx';
import { Aviso, Ingreso } from '../components/ui.jsx';
import AlertaPantalla from '../components/AlertaPantalla.jsx';
import IconoEstado from '../components/admin/IconoEstado.jsx';
import EstadoServicios from '../components/admin/EstadoServicios.jsx';
import { LineaEventos, Rechazos } from '../components/admin/Eventos.jsx';
import GraficoFranjas, { LeyendaOcupacion } from '../components/admin/GraficoFranjas.jsx';
import { incidencias } from '../components/admin/estado.js';
import { useAuth } from '../hooks/useAuth.js';
import { useAlertas } from '../hooks/useAlertas.js';

const ROLES = ['administrador'];

export default function Admin() {
  const { token, usuario, entrar, salir } = useAuth('admin', ROLES);
  const [aviso, setAviso] = useState(null);
  const [pestana, setPestana] = useState('monitoreo');
  const { alerta, pendientes, avisar, cerrar } = useAlertas();

  // Resultado de una acción: si salió bien se cierra solo; si falló, espera al usuario.
  const informar = useCallback((ok, titulo, mensaje) => {
    avisar(ok ? { tono: 'ok', titulo, mensaje, autocierreMs: 2500 } : { tono: 'mal', titulo, mensaje });
  }, [avisar]);

  if (!token) {
    return (
      <Marco titulo="Administración" angosto>
        <Ingreso
          titulo="Ingreso del administrador"
          correoInicial="admin@uan.edu.co"
          nota="Usuario de prueba: admin@uan.edu.co · clave sipec123"
          onEntrar={async (correo, clave) => {
            const r = await entrar(correo, clave);
            if (!r.ok) setAviso(['mal', r.error]);
          }}
        />
        <Aviso aviso={aviso} />
      </Marco>
    );
  }

  const nav = [
    { texto: 'Monitoreo', activo: pestana === 'monitoreo', onClick: () => setPestana('monitoreo') },
    { texto: 'Gestión', activo: pestana === 'gestion', onClick: () => setPestana('gestion') },
  ];

  return (
    <Marco titulo="Administración" usuario={usuario} onSalir={salir} ancho claro nav={nav}>
      {pestana === 'monitoreo' ? <Monitoreo token={token} informar={informar} /> : <Gestion token={token} informar={informar} />}
      <AlertaPantalla alerta={alerta} pendientes={pendientes} onCerrar={cerrar} />
    </Marco>
  );
}

// ------------------------------------------------------------------ Monitoreo (SSE)
function Monitoreo({ token, informar }) {
  const [datos, setDatos] = useState(null);

  useEffect(() => {
    let vivo = true;
    fetch('/api/v1/admin/monitor', { headers: { authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => vivo && setDatos(d))
      .catch(() => {});
    const es = new EventSource(`/api/v1/admin/monitor/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('monitor', (e) => setDatos(JSON.parse(e.data)));
    return () => { vivo = false; es.close(); };
  }, [token]);

  async function pasarela(modo) {
    const r = await fetch('/api/v1/admin/pasarela/modo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ modo }),
    });
    if (!r.ok) return informar(false, 'No se pudo contactar la pasarela');
    if (modo === 'caida') informar(true, 'Pasarela en modo «caída»', 'El próximo pago abrirá el circuito.');
    else informar(true, 'Pasarela restablecida', 'El circuito se cerrará en unos 30 s.');
  }

  if (!datos) return <p className="muted">Cargando el estado del sistema…</p>;

  const activas = incidencias(datos.instancias, datos.circuito);
  const ok = activas.length === 0;

  return (
    <div className="monitor">
      <header className="monitor-titular" role={ok ? 'status' : 'alert'}>
        <IconoEstado tono={ok ? 'ok' : 'mal'} grande />
        <h1>{ok ? 'Todos los servicios funcionan' : `${activas.length} ${activas.length === 1 ? 'incidencia activa' : 'incidencias activas'}`}</h1>
        <p className="muted">{ok ? 'Instancias con latido al día y pasarela respondiendo.' : activas.join(' · ')}</p>
      </header>

      <div className="monitor-cuerpo">
        <section aria-labelledby="servicios-titulo">
          <h2 id="servicios-titulo" className="monitor-seccion">Servicios</h2>
          <EstadoServicios instancias={datos.instancias} circuito={datos.circuito} onPasarela={pasarela} />
        </section>

        <section aria-labelledby="eventos-titulo">
          <h2 id="eventos-titulo" className="monitor-seccion">Eventos</h2>
          <div className="monitor-caja">
            <LineaEventos alertas={datos.alertas} />
          </div>
          <h2 className="monitor-seccion">Rechazos de seguridad</h2>
          <div className="monitor-caja">
            <Rechazos rechazos={datos.rechazosRecientes} />
          </div>
        </section>
      </div>

      <footer className="leyenda leyenda-estados">
        <span><i className="ok" /> Disponible</span>
        <span><i className="aviso" /> Degradado</span>
        <span><i className="mal" /> Caído o retirado</span>
      </footer>
    </div>
  );
}

// ------------------------------------------------------------------ Gestión (cupos + hora pico)
function Gestion({ token, informar }) {
  const [franjas, setFranjas] = useState([]);
  const [reporte, setReporte] = useState([]);
  const [fecha, setFecha] = useState('');

  const cargar = useCallback(async () => {
    const auth = { authorization: `Bearer ${token}` };
    const [f, r] = await Promise.all([
      fetch('/api/v1/franjas?cafeteria=1', { headers: auth }).then((x) => x.json()),
      fetch('/api/v1/admin/reporte-hora-pico', { headers: auth }).then((x) => x.json()),
    ]);
    setFranjas(f.franjas || []);
    setFecha(f.fecha || '');
    setReporte(r.franjas || []);
  }, [token]);

  useEffect(() => { cargar(); }, [cargar]);

  async function guardarCupo(id, valor) {
    const cupoMax = parseInt(valor, 10);
    if (!(cupoMax >= 0 && cupoMax <= 5000)) return informar(false, 'Cupo no válido', 'Debe estar entre 0 y 5000.');
    const r = await fetch(`/api/v1/admin/franjas/${id}/cupo`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ cupoMax }),
    });
    informar(r.ok, r.ok ? `Cupo actualizado a ${cupoMax}` : 'No se pudo cambiar el cupo', r.ok ? 'Se refleja en la App Comensal sin reiniciar.' : undefined);
    cargar();
  }

  const ventas = reporte.reduce((s, r) => s + r.ventas, 0);
  const activos = reporte.reduce((s, r) => s + r.activos, 0);

  return (
    <div className="gestion">
      <header className="gestion-cabeza">
        <h1>Gestión del día</h1>
        <p className="muted">{fecha} · {activos} pedidos activos · {new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(ventas)} en ventas</p>
      </header>

      <div className="gestion-graficos">
        <section className="monitor-caja">
          <h2>Ocupación por franja</h2>
          <GraficoFranjas reporte={reporte} medida="ocupacion" />
          <LeyendaOcupacion />
        </section>
        <section className="monitor-caja">
          <h2>Ventas por franja</h2>
          <GraficoFranjas reporte={reporte} medida="ventas" />
          <p className="leyenda"><span>La franja con más pedidos activos aparece resaltada (hora pico).</span></p>
        </section>
      </div>

      <section className="monitor-caja">
        <h2>Cupos de hoy</h2>
        {franjas.length === 0 ? <p className="muted">No hay franjas para hoy.</p> : (
          <ul className="cupos">
            {franjas.map((f) => <FilaCupo key={f.id} f={f} onGuardar={guardarCupo} />)}
          </ul>
        )}
      </section>
    </div>
  );
}

function FilaCupo({ f, onGuardar }) {
  const [valor, setValor] = useState(f.cupoMax);
  useEffect(() => { setValor(f.cupoMax); }, [f.cupoMax]);
  const cambiado = String(valor) !== String(f.cupoMax);
  return (
    <li>
      <span className="cupo-franja">{f.etiqueta}</span>
      <span className="tenue">{f.disponibles} disponibles</span>
      <label className="cupo-campo">
        <span className="tenue">Cupo</span>
        <input
          type="number"
          min="0"
          max="5000"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          aria-label={`Cupo máximo de ${f.etiqueta}`}
        />
      </label>
      <button className="btn chico" type="button" disabled={!cambiado} onClick={() => onGuardar(f.id, valor)}>Guardar</button>
    </li>
  );
}
