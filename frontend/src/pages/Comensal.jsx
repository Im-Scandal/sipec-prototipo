import { useCallback, useEffect, useRef, useState } from 'react';
import Marco from '../components/Marco.jsx';
import { Aviso, EstadoPedido, Ingreso } from '../components/ui.jsx';
import CodigoRecogida from '../components/CodigoRecogida.jsx';
import PlatoCard from '../components/PlatoCard.jsx';
import ElegirFranja from '../components/comensal/ElegirFranja.jsx';
import ResumenPedido from '../components/comensal/ResumenPedido.jsx';
import ListaPedidos from '../components/comensal/ListaPedidos.jsx';
import MiniPlato from '../components/comensal/MiniPlato.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useAlertas } from '../hooks/useAlertas.js';
import AlertaPantalla from '../components/AlertaPantalla.jsx';
import { hora, nuevaClave, pesos } from '../lib/api.js';

const ROLES = ['cliente'];

function Pasos({ n }) {
  return (
    <div className="pasos" aria-hidden="true">
      {[1, 2, 3].map((i) => <span key={i} className={i <= n ? 'hecho' : ''} />)}
    </div>
  );
}

export default function Comensal() {
  const { token, usuario, entrar, salir, llamar } = useAuth('comensal', ROLES);
  const [aviso, setAviso] = useState(null);
  const [vista, setVista] = useState('menu'); // menu | franja | pedido | lista
  const [menu, setMenu] = useState([]);
  const [carrito, setCarrito] = useState({});
  const [franjas, setFranjas] = useState([]);
  const [sugerida, setSugerida] = useState(null);
  const [franjaId, setFranjaId] = useState(null);
  const [pedido, setPedido] = useState(null);
  const [misPedidos, setMisPedidos] = useState([]);
  const [avisos, setAvisos] = useState([]);
  const clavePedido = useRef(null);
  const clavePago = useRef(null);
  const fuente = useRef(null);
  const { alerta, pendientes, avisar, cerrar: cerrarAlerta } = useAlertas();

  const cerrarSSE = useCallback(() => {
    if (fuente.current) { fuente.current.close(); fuente.current = null; }
  }, []);
  useEffect(() => cerrarSSE, [cerrarSSE]);

  const cargarMenu = useCallback(async () => {
    const r = await llamar('GET', '/menu/1');
    setMenu(r.ok ? r.datos.productos : []);
  }, [llamar]);

  useEffect(() => { if (token) cargarMenu(); }, [token, cargarMenu]);

  const escuchar = useCallback((pedidoId) => {
    cerrarSSE();
    setAvisos([]);
    const es = new EventSource(`/api/v1/pedidos/${pedidoId}/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('notificacion', async (e) => {
      const n = JSON.parse(e.data);
      setAvisos((prev) => [`${hora(n.enviado)} · ${n.mensaje}`, ...prev]);
      const r = await llamar('GET', `/pedidos/${pedidoId}`);
      if (r.ok) setPedido(r.datos);
    });
    fuente.current = es;
  }, [token, llamar, cerrarSSE]);

  if (!token) {
    return (
      <Marco titulo="App Comensal" angosto>
        <Ingreso
          titulo="Ingresa para pedir"
          correoInicial="ana@uan.edu.co"
          nota="Usuarios de prueba: ana@uan.edu.co o luis@uan.edu.co · clave sipec123"
          onEntrar={async (correo, clave) => {
            const r = await entrar(correo, clave);
            if (!r.ok) setAviso(['mal', r.error]);
          }}
        />
        <Aviso aviso={aviso} />
      </Marco>
    );
  }

  const lineasCarrito = Object.entries(carrito)
    .map(([id, n]) => ({ p: menu.find((x) => x.id === id), n }))
    .filter((l) => l.p);
  const total = lineasCarrito.reduce((s, l) => s + l.p.precio * l.n, 0);
  const unidades = Object.values(carrito).reduce((a, b) => a + b, 0);

  function cambiar(id, d) {
    setCarrito((c) => {
      const n = Math.max(0, Math.min(10, (c[id] || 0) + d));
      const copia = { ...c };
      if (n) copia[id] = n; else delete copia[id];
      return copia;
    });
  }

  async function irAFranja() {
    const r = await llamar('GET', '/franjas?cafeteria=1');
    if (!r.ok) return setAviso(['mal', 'No se pudieron cargar las franjas.']);
    setFranjas(r.datos.franjas);
    setSugerida(r.datos.sugerida);
    setFranjaId((actual) => {
      const valida = r.datos.franjas.find((f) => f.id === actual && f.disponibles > 0);
      return valida ? actual : r.datos.sugerida;
    });
    setAviso(null);
    setVista('franja');
  }

  async function abrirPedido(id, mensaje) {
    const r = await llamar('GET', `/pedidos/${id}`);
    if (!r.ok) { setAviso(['mal', 'No se encontró el pedido.']); return setVista('menu'); }
    clavePago.current = clavePago.current || nuevaClave();
    setPedido(r.datos);
    escuchar(id);
    setAviso(mensaje || null);
    setVista('pedido');
  }

  async function pagar(p = pedido, clave = clavePago.current) {
    setAviso(['info', 'Procesando el pago…']);
    const r = await llamar('POST', `/pedidos/${p.id}/pagar`, { cabeceras: { 'idempotency-key': clave } });
    if (r.ok) {
      setPedido(r.datos.pedido);
      setAviso(r.datos.alternativa ? ['aviso', r.datos.mensaje] : ['info', 'Pago en proceso. Te avisamos cuando se apruebe.']);
    } else {
      setAviso(['mal', r.datos?.error || 'No se pudo procesar el pago.']);
    }
  }

  async function confirmarYPagar() {
    clavePedido.current = clavePedido.current || nuevaClave();
    const items = Object.entries(carrito).map(([productoId, cantidad]) => ({ productoId, cantidad }));
    const r = await llamar('POST', '/pedidos', {
      cuerpo: { cafeteriaId: 1, franjaId, items },
      cabeceras: { 'idempotency-key': clavePedido.current },
    });
    if (r.estado === 409 && r.datos.motivo === 'FRANJA_LLENA') {
      clavePedido.current = null;
      const s = r.datos.siguienteFranja;
      setAviso(['aviso', s ? `La franja se llenó. Te proponemos ${s.etiqueta} (${s.disponibles} cupos).` : 'Ya no hay franjas con cupo hoy.']);
      setFranjaId(s ? s.id : null);
      return irAFranja();
    }
    if (r.estado === 409 && r.datos.motivo === 'PEDIDO_EN_CURSO') {
      clavePedido.current = null;
      return abrirPedido(r.datos.pedidoId, ['aviso', r.datos.error]);
    }
    if (!r.ok) {
      clavePedido.current = null;
      setAviso(['mal', r.datos?.error || 'No se pudo crear el pedido.']);
      return setVista(r.datos?.motivo === 'SIN_STOCK' ? 'menu' : 'franja');
    }
    clavePedido.current = null;
    clavePago.current = nuevaClave();
    setCarrito({});
    setPedido(r.datos);
    escuchar(r.datos.id);
    setVista('pedido');
    await pagar(r.datos, clavePago.current);
  }

  async function reintentarPago(rechazado) {
    if (rechazado) clavePago.current = nuevaClave();
    await pagar();
  }

  async function pagarEnCaja() {
    const r = await llamar('POST', `/pedidos/${pedido.id}/pago-en-caja`);
    if (r.ok) { setPedido(r.datos); setAviso(['ok', 'Pedido confirmado. Paga en caja al recogerlo.']); }
    else setAviso(['mal', r.datos?.error || 'No se pudo.']);
  }

  // Pide confirmación con la alerta a pantalla completa antes de cancelar.
  function cancelar() {
    avisar({
      tono: 'aviso',
      titulo: '¿Cancelar este pedido?',
      mensaje: 'Si ya pagaste, el reembolso es automático.',
      acciones: [
        { texto: 'Sí, cancelar', principal: true, alHacer: confirmarCancelacion },
        { texto: 'Volver' },
      ],
    });
  }

  async function confirmarCancelacion() {
    const r = await llamar('POST', `/pedidos/${pedido.id}/cancelar`, { cuerpo: { motivo: 'CANCELADO_POR_COMENSAL' } });
    if (r.ok) {
      setPedido(r.datos.pedido);
      setAviso(['ok', r.datos.reembolso === 'INICIADO' ? 'Pedido cancelado. Tu reembolso ya está en proceso.' : 'Pedido cancelado.']);
    } else setAviso(['mal', r.datos?.error || 'No se pudo cancelar.']);
  }

  async function verMisPedidos() {
    const r = await llamar('GET', '/pedidos');
    setMisPedidos(r.datos?.pedidos || []);
    setVista('lista');
  }

  function nuevoPedido() {
    cerrarSSE();
    setPedido(null);
    setAviso(null);
    setVista('menu');
    cargarMenu();
  }

  const franjaElegida = franjas.find((f) => f.id === franjaId) || null;
  const nav = [
    { texto: 'Menú', activo: vista === 'menu' || vista === 'franja', onClick: nuevoPedido },
    { texto: 'Mis pedidos', activo: vista === 'lista', onClick: verMisPedidos },
  ];

  return (
    <Marco titulo="App Comensal" usuario={usuario} onSalir={salir} ancho nav={nav}>
      <Aviso aviso={aviso} />
      <AlertaPantalla alerta={alerta} pendientes={pendientes} onCerrar={cerrarAlerta} />

      {vista === 'menu' && (
        <>
          <Pasos n={1} />
          <section className="menu-hero">
            <p className="chip">Menú de hoy</p>
            <h2>¿Qué se te antoja hoy?</h2>
            <p className="muted">Agrega los platos que quieras y luego eliges a qué hora recoges.</p>
          </section>

          {menu.length === 0 && <p className="muted">No hay productos disponibles ahora mismo.</p>}
          <div className="rejilla-platos">
            {menu.map((p) => (
              <PlatoCard key={p.id} producto={p} cantidad={carrito[p.id] || 0} onCambiar={cambiar} />
            ))}
          </div>
          {unidades > 0 && (
            <div className="barra-carrito">
              <span className="barra-carrito-info">
                <strong>{unidades} {unidades === 1 ? 'plato' : 'platos'}</strong>
                <span>{pesos(total)}</span>
              </span>
              <button className="btn primario" type="button" onClick={irAFranja}>Elegir hora de recogida</button>
            </div>
          )}
        </>
      )}

      {vista === 'franja' && (
        <>
          <Pasos n={2} />
          <div className="checkout">
            <ElegirFranja franjas={franjas} sugerida={sugerida} elegida={franjaId} onElegir={setFranjaId} />
            <ResumenPedido
              lineas={lineasCarrito}
              total={total}
              franja={franjaElegida}
              onConfirmar={confirmarYPagar}
              onVolver={() => setVista('menu')}
            />
          </div>
          {/* En celular el resumen queda abajo: esta barra deja confirmar sin bajar hasta él. */}
          <div className="barra-carrito solo-movil">
            <span className="barra-carrito-info">
              <strong>{franjaElegida ? `Recoges ${hora(franjaElegida.inicio)}` : 'Elige una hora'}</strong>
              <span>{pesos(total)}</span>
            </span>
            <button className="btn primario" type="button" disabled={!franjaElegida} onClick={confirmarYPagar}>Confirmar y pagar</button>
          </div>
        </>
      )}

      {vista === 'pedido' && pedido && (
        <PedidoVista
          pedido={pedido}
          token={token}
          avisos={avisos}
          onReintentar={reintentarPago}
          onPagarCaja={pagarEnCaja}
          onPagarAhora={() => reintentarPago(true)}
          onCancelar={cancelar}
          onNuevo={nuevoPedido}
        />
      )}

      {vista === 'lista' && <ListaPedidos pedidos={misPedidos} onAbrir={(id) => abrirPedido(id)} onNuevo={nuevoPedido} />}
    </Marco>
  );
}

function PedidoVista({ pedido: p, token, avisos, onReintentar, onPagarCaja, onPagarAhora, onCancelar, onNuevo }) {
  const pendiente = p.estado === 'PENDIENTE_PAGO';
  const fallaPago = pendiente && ['ERROR_PASARELA', 'RECHAZADO'].includes(p.pagoEstado);
  const cancelable = ['PENDIENTE_PAGO', 'CONFIRMADO'].includes(p.estado);
  const enCocina = ['EN_PREPARACION', 'LISTO'].includes(p.estado);

  return (
    <>
      <Pasos n={pendiente ? 2 : 3} />
      <div className="pedido-vista">
        <div className="pedido-principal">
          <section className="panel">
            <div className="panel-cabeza">
              <h2>Pedido #{p.numero}</h2>
              <EstadoPedido estado={p.estado} />
            </div>
            <div className="fila"><span className="muted">Recogida</span><strong>{hora(p.franja.inicio)} – {hora(p.franja.fin)}</strong></div>
            <ul className="resumen-lineas" style={{ marginTop: '.75rem' }}>
              {p.lineas.map((l) => (
                <li key={l.productoId}>
                  <MiniPlato productoId={l.productoId} />
                  <span className="resumen-plato">
                    <strong>{l.nombre}</strong>
                    <span className="tenue">{l.cantidad} × {pesos(l.precioUnitario)}</span>
                  </span>
                  <span className="resumen-precio">{pesos(l.precioUnitario * l.cantidad)}</span>
                </li>
              ))}
            </ul>
            <hr />
            <div className="fila"><strong>Total</strong><strong>{pesos(p.total)}</strong></div>
            <div className="fila tenue"><span>Pago</span><span>{p.pagoEnCaja ? 'En caja al recoger' : p.pagoEstado}</span></div>
            {p.motivoCancelacion && (
              <div className="aviso-caja mal" style={{ marginTop: '.75rem', marginBottom: 0 }}>
                Motivo: {p.motivoCancelacion === 'AGOTADO' ? 'producto agotado' : p.motivoCancelacion}
              </div>
            )}
          </section>

          <section className="panel">
            <h2>Avisos</h2>
            <ul className="muted" style={{ listStyle: 'none', padding: 0, margin: '.5rem 0 0', display: 'grid', gap: '.4rem' }}>
              {avisos.length ? avisos.map((a, i) => <li key={i}>{a}</li>) : <li>Sin avisos todavía.</li>}
            </ul>
          </section>
        </div>

        <div className="pedido-lateral">
          {p.qr && <CodigoRecogida pedidoId={p.id} qr={p.qr} token={token} />}
          {pendiente && p.pagoEstado === 'PENDIENTE' && <div className="aviso-caja info">Esperando la confirmación de la pasarela…</div>}
          {fallaPago && (
            <div className="panel">
              <p className="muted" style={{ marginBottom: '.75rem' }}>El pago no se completó. Puedes reintentar o pagar en caja al recoger.</p>
              <button className="btn primario bloque" type="button" onClick={() => onReintentar(p.pagoEstado === 'RECHAZADO')}>Reintentar pago</button>
              <button className="btn bloque" type="button" onClick={onPagarCaja} style={{ marginTop: '.5rem' }}>Pagar en caja al recoger</button>
            </div>
          )}
          {pendiente && p.pagoEstado === 'SIN_PAGO' && (
            <button className="btn primario bloque" type="button" onClick={onPagarAhora}>Pagar ahora</button>
          )}
          {cancelable && <button className="btn peligro bloque" type="button" onClick={onCancelar}>Cancelar pedido</button>}
          {enCocina && (
            <p className="tenue">El pedido ya está en cocina y no se puede cancelar desde la app. Si lo necesitas, acércate al mostrador.</p>
          )}
          <button className="btn bloque" type="button" onClick={onNuevo}>Hacer otro pedido</button>
        </div>
      </div>
    </>
  );
}
