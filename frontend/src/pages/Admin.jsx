import { useCallback, useEffect, useRef, useState } from 'react';
import Marco from '../components/Marco.jsx';
import { Aviso, Chip, Ingreso } from '../components/ui.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { hora, pesos } from '../lib/api.js';

const ROLES = ['administrador'];
const seg = (ms) => Math.round(ms / 1000);
const NIVEL = { critica: 'mal', aviso: 'aviso', info: 'ok' };
const CIRCUITO = {
  CERRADO: ['ok', 'Cerrado', 'La pasarela responde con normalidad.'],
  SEMIABIERTO: ['aviso', 'Semiabierto', 'Probando una llamada tras la caída.'],
  ABIERTO: ['mal', 'Abierto', 'Pasarela caída: los pagos se derivan a caja.'],
  DESCONOCIDO: ['neutro', 'Desconocido', 'El servicio de Pagos no respondió.'],
};

export default function Admin() {
  const { token, usuario, entrar, salir } = useAuth('admin', ROLES);
  const [aviso, setAviso] = useState(null);
  const [pestana, setPestana] = useState('monitoreo');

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

  return (
    <Marco titulo="Administración" usuario={usuario} onSalir={salir}>
      <div className="pestanas" role="tablist" aria-label="Secciones de administración">
        <button role="tab" aria-selected={pestana === 'monitoreo'} className={pestana === 'monitoreo' ? 'activa' : ''} onClick={() => setPestana('monitoreo')}>Monitoreo y alertas</button>
        <button role="tab" aria-selected={pestana === 'gestion'} className={pestana === 'gestion' ? 'activa' : ''} onClick={() => setPestana('gestion')}>Gestión</button>
      </div>
      {pestana === 'monitoreo' ? <Monitoreo token={token} /> : <Gestion token={token} />}
    </Marco>
  );
}

// ------------------------------------------------------------------ Monitoreo (SSE)
function Monitoreo({ token }) {
  const [datos, setDatos] = useState(null);
  const [aviso, setAviso] = useState(null);
  const fuente = useRef(null);

  useEffect(() => {
    let vivo = true;
    fetch('/api/v1/admin/monitor', { headers: { authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => vivo && setDatos(d))
      .catch(() => {});
    const es = new EventSource(`/api/v1/admin/monitor/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('monitor', (e) => setDatos(JSON.parse(e.data)));
    fuente.current = es;
    return () => { vivo = false; es.close(); };
  }, [token]);

  async function pasarela(modo, texto) {
    const r = await fetch('/api/v1/admin/pasarela/modo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ modo }),
    });
    setAviso(r.ok ? ['ok', texto] : ['mal', 'No se pudo contactar la pasarela.']);
  }

  if (!datos) return <p className="muted">Cargando el estado del sistema…</p>;

  const { instancias, circuito, alertas, rechazosRecientes } = datos;
  const criticas = [];
  for (const lista of Object.values(instancias)) {
    for (const i of lista) {
      if (i.retirada) criticas.push(`${i.instancia} retirada`);
      else if (!i.sano) criticas.push(`${i.instancia} no responde`);
    }
  }
  if (circuito.estado === 'ABIERTO') criticas.push('circuito de la pasarela abierto');
  const [cTono, cTexto, cDetalle] = CIRCUITO[circuito.estado] || CIRCUITO.DESCONOCIDO;

  return (
    <>
      {criticas.length > 0 && (
        <div className="banner-critico" role="alert">
          Alerta crítica · {criticas.length} activa(s): {criticas.join(' · ')}
        </div>
      )}
      <Aviso aviso={aviso} />

      <div className="tira tira-2">
        <section className="panel">
          <h2>Instancias</h2>
          <div className="rejilla-instancias" style={{ marginTop: '.75rem' }}>
            {Object.keys(instancias).sort().flatMap((servicio) =>
              instancias[servicio].map((i) => {
                const tono = i.retirada ? 'mal' : !i.sano ? 'aviso' : 'ok';
                const texto = i.retirada ? 'Retirada' : !i.sano ? 'No sana' : 'Disponible';
                return (
                  <div className={`tarjeta-inst ${tono}`} key={i.instancia}>
                    <div className="fila"><strong>{servicio}</strong><Chip tono={tono}>{texto}</Chip></div>
                    <div className="tenue">{i.instancia}</div>
                    <div className="tenue">último latido hace {seg(i.ultimoLatidoHaceMs)} s</div>
                  </div>
                );
              }),
            )}
          </div>
        </section>

        <section className="panel">
          <h2>Pasarela de pagos</h2>
          <div className={`tarjeta-inst ${cTono}`} style={{ marginTop: '.75rem' }}>
            <div className="fila"><strong>Circuit breaker</strong><Chip tono={cTono}>{cTexto}</Chip></div>
            <div className="tenue">
              {cDetalle}{circuito.abiertoHaceMs != null ? ` · abierto hace ${seg(circuito.abiertoHaceMs)} s` : ''}
            </div>
            <div className="acciones" style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap', marginTop: '.75rem' }}>
              <button className="btn peligro chico" type="button" onClick={() => pasarela('caida', 'Pasarela en modo «caída»: el próximo pago abrirá el circuito.')}>Simular pasarela caída</button>
              <button className="btn primario chico" type="button" onClick={() => pasarela('normal', 'Pasarela restablecida: el circuito se cerrará en ~30 s.')}>Restablecer pasarela</button>
            </div>
          </div>
        </section>
      </div>

      <div className="tira tira-2">
        <section className="panel">
          <h2>Alertas</h2>
          {alertas.length === 0 ? <p className="muted">Sin alertas por ahora.</p> : (
            <ol className="linea-tiempo" style={{ marginTop: '.75rem' }}>
              {alertas.map((a, i) => (
                <li className={`hito ${NIVEL[a.nivel] || ''}`} key={i}>
                  <span className="hora">{hora(a.t)}</span>
                  <Chip tono={NIVEL[a.nivel] || 'neutro'}>{a.nivel}</Chip>
                  <span>{a.detalle}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="panel">
          <h2>Rechazos de seguridad recientes</h2>
          {rechazosRecientes.length === 0 ? <p className="muted">Sin rechazos recientes.</p> : (
            <table className="tabla" style={{ marginTop: '.5rem' }}>
              <thead><tr><th>Hora</th><th>Estado</th><th>Motivo</th><th>Ruta</th></tr></thead>
              <tbody>
                {rechazosRecientes.map((r, i) => (
                  <tr key={i}>
                    <td>{hora(r.t)}</td>
                    <td><Chip tono="mal">{r.estado}</Chip></td>
                    <td>{r.motivo}</td>
                    <td className="mono tenue">{r.metodo} {r.ruta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Gestión (cupos + hora pico)
function Gestion({ token }) {
  const [franjas, setFranjas] = useState([]);
  const [reporte, setReporte] = useState([]);
  const [fecha, setFecha] = useState('');
  const [aviso, setAviso] = useState(null);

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
    if (!(cupoMax >= 0 && cupoMax <= 5000)) return setAviso(['mal', 'El cupo debe estar entre 0 y 5000.']);
    const r = await fetch(`/api/v1/admin/franjas/${id}/cupo`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ cupoMax }),
    });
    setAviso(r.ok ? ['ok', `Cupo actualizado a ${cupoMax}. Se refleja en la App Comensal sin reiniciar.`] : ['mal', 'No se pudo cambiar el cupo.']);
    cargar();
  }

  const pico = reporte.reduce((a, b) => (b.activos > (a?.activos ?? -1) ? b : a), null);

  return (
    <>
      <Aviso aviso={aviso} />
      <div className="tira tira-2">
        <section className="panel">
          <h2>Cupos de hoy <span className="tenue">({fecha})</span></h2>
          {franjas.length === 0 ? <p className="muted">No hay franjas para hoy.</p> : (
            <table className="tabla" style={{ marginTop: '.5rem' }}>
              <thead><tr><th>Franja</th><th>Disponibles</th><th>Cupo máximo</th><th /></tr></thead>
              <tbody>
                {franjas.map((f) => <FilaCupo key={f.id} f={f} onGuardar={guardarCupo} />)}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel">
          <h2>Reporte de hora pico</h2>
          {reporte.length === 0 ? <p className="muted">Sin datos todavía.</p> : (
            <table className="tabla" style={{ marginTop: '.5rem' }}>
              <thead><tr><th>Franja</th><th>Activos</th><th>Entregados</th><th>Cancelados</th><th>Ventas</th></tr></thead>
              <tbody>
                {reporte.map((r) => (
                  <tr key={r.franja} className={pico && r.franja === pico.franja && r.activos > 0 ? 'destacada' : ''}>
                    <td>{hora(r.inicio)}{pico && r.franja === pico.franja && r.activos > 0 && <> <Chip tono="aviso">hora pico</Chip></>}</td>
                    <td>{r.activos}</td>
                    <td>{r.entregados}</td>
                    <td>{r.cancelados}</td>
                    <td>{pesos(r.ventas)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}

function FilaCupo({ f, onGuardar }) {
  const [valor, setValor] = useState(f.cupoMax);
  useEffect(() => { setValor(f.cupoMax); }, [f.cupoMax]);
  return (
    <tr>
      <td>{f.etiqueta}</td>
      <td>{f.disponibles}</td>
      <td>
        <input
          type="number"
          min="0"
          max="5000"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          style={{ width: '6rem' }}
          aria-label={`Cupo máximo de ${f.etiqueta}`}
        />
      </td>
      <td><button className="btn chico" type="button" onClick={() => onGuardar(f.id, valor)}>Guardar</button></td>
    </tr>
  );
}
