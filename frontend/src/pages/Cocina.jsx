import { useCallback, useEffect, useRef, useState } from 'react';
import Marco from '../components/Marco.jsx';
import { Aviso, Chip, Ingreso } from '../components/ui.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { detallePlato } from '../lib/platos.js';

const ROLES = ['cocina', 'administrador'];
const QUINCE_MIN = 15 * 60000;

export default function Cocina() {
  const { token, usuario, entrar, salir, llamar } = useAuth('cocina', ROLES);
  const [aviso, setAviso] = useState(null);
  const [franjas, setFranjas] = useState([]);
  const [productos, setProductos] = useState([]);
  const [codigoQr, setCodigoQr] = useState('');
  const [conexion, setConexion] = useState('desconectado');
  const fuente = useRef(null);

  const cargar = useCallback(async () => {
    const [cola, prod] = await Promise.all([
      llamar('GET', '/cocina/cola?cafeteria=1'),
      llamar('GET', '/cocina/productos?cafeteria=1'),
    ]);
    setFranjas(cola.datos?.franjas || []);
    setProductos(prod.datos?.productos || []);
  }, [llamar]);

  const conectar = useCallback(() => {
    if (fuente.current) fuente.current.close();
    const es = new EventSource(`/api/v1/cocina/stream?token=${encodeURIComponent(token)}`);
    es.onopen = () => setConexion('en vivo');
    es.onerror = () => setConexion('reconectando…');
    for (const tipo of ['nuevo', 'cancelado', 'actualizado']) {
      es.addEventListener(tipo, (e) => {
        if (tipo === 'cancelado') {
          const p = JSON.parse(e.data);
          setAviso(['mal', `Pedido #${p.numero} cancelado: no prepararlo.`]);
        }
        cargar();
      });
    }
    fuente.current = es;
  }, [token, cargar]);

  useEffect(() => {
    if (!token) return undefined;
    cargar();
    conectar();
    return () => { if (fuente.current) fuente.current.close(); };
  }, [token, cargar, conectar]);

  if (!token) {
    return (
      <Marco titulo="Cocina" angosto>
        <Ingreso
          titulo="Ingreso del personal de cocina"
          correoInicial="cocina@uan.edu.co"
          nota="Usuario de prueba: cocina@uan.edu.co · clave sipec123"
          onEntrar={async (correo, clave) => {
            const r = await entrar(correo, clave);
            if (!r.ok) setAviso(['mal', r.error]);
          }}
        />
        <Aviso aviso={aviso} />
      </Marco>
    );
  }

  async function avanzar(id, nuevo) {
    const r = await llamar('PATCH', `/cocina/pedidos/${id}/estado`, { cuerpo: { estado: nuevo } });
    if (!r.ok) setAviso(['mal', r.datos?.error || 'No se pudo cambiar el estado.']);
    cargar();
  }

  async function cancelarAgotado(id) {
    if (!window.confirm('¿Cancelar por producto agotado? El comensal recibe reembolso y aviso.')) return;
    const r = await llamar('POST', `/pedidos/${id}/cancelar`, { cuerpo: { motivo: 'AGOTADO' } });
    setAviso(r.ok ? ['ok', 'Pedido cancelado. Se notificó al comensal.'] : ['mal', r.datos?.error || 'No se pudo cancelar.']);
    cargar();
  }

  async function agotar(id, agotado) {
    const cuerpo = agotado ? { agotado: true } : { agotado: false, stock: 50 };
    const r = await llamar('PUT', `/cocina/productos/${id}/agotado`, { cuerpo });
    setAviso(r.ok ? ['ok', agotado ? 'Producto retirado del menú.' : 'Producto repuesto (50 unidades).'] : ['mal', r.datos?.error]);
    cargar();
  }

  async function entregar() {
    const qr = codigoQr.trim();
    if (!qr) return;
    const r = await llamar('POST', '/cocina/entregas', { cuerpo: { qr } });
    setAviso(r.ok ? ['ok', `Pedido #${r.datos.numero} entregado a ${r.datos.usuarioNombre}.`] : ['mal', r.datos?.error || 'No se pudo entregar.']);
    setCodigoQr('');
    cargar();
  }

  const ahora = Date.now();
  const activas = franjas.filter((f) => f.pedidos.some((p) => ['CONFIRMADO', 'EN_PREPARACION', 'LISTO'].includes(p.estado)));
  const proxima = activas.find((f) => new Date(f.inicio).getTime() + QUINCE_MIN > ahora) || activas[0];

  return (
    <Marco titulo="Pantalla de Cocina" usuario={usuario} onSalir={salir}>
      <div className="panel-cabeza">
        <h2 style={{ margin: 0 }}>Cola de preparación</h2>
        <Chip tono={conexion === 'en vivo' ? 'ok' : 'aviso'} punto>{conexion}</Chip>
      </div>
      <Aviso aviso={aviso} />

      <div className="columnas-cocina">
        <div className="tablero">
          {activas.length === 0 && <div className="panel">No hay pedidos en cola.</div>}
          {activas.map((f) => (
            <section className={`columna ${f === proxima ? 'proxima' : ''}`} key={f.franjaId}>
              <h3>
                {f.etiqueta}
                {f === proxima && <Chip tono="info">PRÓXIMA</Chip>}
              </h3>
              <div className="totales">
                {Object.entries(f.totales).map(([n, c]) => `${c} ${n}`).join(' · ') || 'Sin pendientes'}
              </div>
              {f.pedidos.filter((p) => p.estado !== 'ENTREGADO').map((p) => (
                <Ticket key={p.pedidoId} p={p} onAvanzar={avanzar} onCancelar={cancelarAgotado} />
              ))}
            </section>
          ))}
        </div>

        <aside style={{ display: 'grid', gap: '1rem', alignContent: 'start' }}>
          <section className="panel">
            <h2>Entregar con el código</h2>
            <p className="muted" style={{ margin: '.4rem 0 .75rem' }}>
              Escanea el QR del comensal o pega aquí su código. Validamos que sea auténtico y de un solo uso.
            </p>
            <div className="campo">
              <input
                value={codigoQr}
                onChange={(e) => setCodigoQr(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && entregar()}
                placeholder="Código del comensal"
                aria-label="Código de recogida del comensal"
              />
            </div>
            <button className="btn primario bloque" type="button" onClick={entregar}>Entregar pedido</button>
          </section>

          <section className="panel">
            <h2>Productos</h2>
            {productos.map((p) => {
              const { img, emoji } = detallePlato(p.id);
              return (
                <div className={`item-prod ${p.disponible ? '' : 'agotado'}`} key={p.id}>
                  <div className="prod-mini" aria-hidden="true">
                    {img ? <img src={img} alt="" loading="lazy" width="48" height="48" /> : <span>{emoji}</span>}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{p.nombre}</div>
                    <div className="tenue">{p.disponible ? `${p.stock} disponibles` : 'Agotado'}</div>
                  </div>
                  {p.disponible
                    ? <button className="btn peligro chico" type="button" onClick={() => agotar(p.id, true)}>Agotado</button>
                    : <button className="btn chico" type="button" onClick={() => agotar(p.id, false)}>Reponer</button>}
                </div>
              );
            })}
          </section>
        </aside>
      </div>
    </Marco>
  );
}

function Ticket({ p, onAvanzar, onCancelar }) {
  const cancelable = ['CONFIRMADO', 'EN_PREPARACION'].includes(p.estado);
  return (
    <article className={`ticket ${p.estado}`}>
      <div className="fila">
        <strong>#{p.numero} · {p.usuarioNombre}</strong>
        {p.estado === 'CANCELADO'
          ? <Chip tono="mal">CANCELADO</Chip>
          : p.pagoEnCaja ? <Chip tono="aviso">Pago en caja</Chip> : <Chip tono="ok">Pagado</Chip>}
      </div>
      <ul>
        {p.lineas.map((l, i) => <li key={i}>{l.cantidad} × {l.nombre}</li>)}
      </ul>
      {p.estado === 'CANCELADO' && (
        <p className="tenue">No preparar · {p.motivoCancelacion === 'AGOTADO' ? 'producto agotado' : 'cancelado por el comensal'}</p>
      )}
      <div className="acciones">
        {p.estado === 'CONFIRMADO' && <button className="btn primario chico" type="button" onClick={() => onAvanzar(p.pedidoId, 'EN_PREPARACION')}>Preparar</button>}
        {p.estado === 'EN_PREPARACION' && <button className="btn primario chico" type="button" onClick={() => onAvanzar(p.pedidoId, 'LISTO')}>Marcar listo</button>}
        {p.estado === 'LISTO' && <Chip tono="ok">Esperando al comensal</Chip>}
        {cancelable && <button className="btn peligro chico" type="button" onClick={() => onCancelar(p.pedidoId)}>Cancelar · agotado</button>}
      </div>
    </article>
  );
}
