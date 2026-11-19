import { useCallback, useEffect, useRef, useState } from 'react';
import Marco from '../components/Marco.jsx';
import { Aviso, Ingreso } from '../components/ui.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useAlertas } from '../hooks/useAlertas.js';
import AlertaPantalla from '../components/AlertaPantalla.jsx';
import TableroCocina from '../components/cocina/TableroCocina.jsx';
import { PanelEntrega, PanelProductos } from '../components/cocina/PanelesLaterales.jsx';
import EscanerQR from '../components/cocina/EscanerQR.jsx';

const ROLES = ['cocina', 'administrador'];
const QUINCE_MIN = 15 * 60000;
const DIEZ_MIN = 10 * 60000;

// Los cancelados solo se muestran unos minutos: sirven de aviso, no de historial.
function canceladoReciente(p, ahora) {
  return ahora - new Date(p.actualizado).getTime() < DIEZ_MIN;
}

export default function Cocina() {
  const { token, usuario, entrar, salir, llamar } = useAuth('cocina', ROLES);
  const [aviso, setAviso] = useState(null);
  const [franjas, setFranjas] = useState([]);
  const [productos, setProductos] = useState([]);
  const [codigoQr, setCodigoQr] = useState('');
  const [conexion, setConexion] = useState('desconectado');
  const [ahora, setAhora] = useState(Date.now());
  const [escaneando, setEscaneando] = useState(false);
  const fuente = useRef(null);
  const canceladosAqui = useRef(new Set());
  const { alerta, pendientes, avisar, cerrar } = useAlertas();

  // Resultado de una acción: si salió bien se cierra solo; si falló, espera al usuario.
  const informar = useCallback((ok, titulo, mensaje) => {
    avisar(ok ? { tono: 'ok', titulo, mensaje, autocierreMs: 2500 } : { tono: 'mal', titulo, mensaje, boton: 'Entendido' });
  }, [avisar]);

  // Refresca los tiempos transcurridos de los tickets cada 20 s.
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 20000);
    return () => clearInterval(t);
  }, []);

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
        const p = JSON.parse(e.data);
        if (tipo === 'nuevo') {
          avisar({ tono: 'nuevo', titulo: `Nuevo pedido #${p.numero}`, mensaje: `${p.usuarioNombre} · recoge ${p.franja}`, boton: 'Ver cola', autocierreMs: 5000 });
        }
        // Si la cancelación la hizo esta misma pantalla, ya se informó al hacerla.
        if (tipo === 'cancelado' && !canceladosAqui.current.delete(p.pedidoId)) {
          const motivo = p.motivoCancelacion === 'AGOTADO' ? 'por producto agotado' : 'por el comensal';
          avisar({ tono: 'mal', titulo: `Pedido #${p.numero} cancelado`, mensaje: `Cancelado ${motivo}. No lo prepares.`, boton: 'Entendido' });
        }
        cargar();
      });
    }
    fuente.current = es;
  }, [token, cargar, avisar]);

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
    if (!r.ok) informar(false, 'No se pudo cambiar el estado', r.datos?.error);
    cargar();
    return r.ok;
  }

  // Arrastrar a una columna posterior: se recorren los pasos intermedios en orden
  // (el servicio solo acepta CONFIRMADO → EN_PREPARACION → LISTO).
  async function mover(p, destino) {
    if (p.estado === 'CONFIRMADO' && !(await avanzar(p.pedidoId, 'EN_PREPARACION'))) return;
    if (destino === 'LISTO') await avanzar(p.pedidoId, 'LISTO');
  }

  async function agotar(id, agotado, silencioso = false) {
    const cuerpo = agotado ? { agotado: true } : { agotado: false, stock: 50 };
    const r = await llamar('PUT', `/cocina/productos/${id}/agotado`, { cuerpo });
    if (!r.ok) informar(false, 'No se pudo actualizar el producto', r.datos?.error);
    else if (!agotado) informar(true, 'Producto repuesto', '50 unidades disponibles de nuevo.');
    else if (!silencioso) informar(true, 'Producto retirado del menú', 'Los pedidos que lo incluyen quedan bloqueados para preparar.');
    cargar();
    return r.ok;
  }

  // Falta un producto de un pedido. El pedido no se puede modificar a medias: o se
  // sigue con lo demás (avisando al comensal al entregar) o se cancela con reembolso.
  function preguntarSinStock(pedido, linea) {
    avisar({
      tono: 'aviso',
      titulo: `Sin stock: ${linea.nombre}`,
      mensaje: `Se retira del menú. ¿Qué pasa con el pedido #${pedido.numero} de ${pedido.usuarioNombre}?`,
      acciones: [
        { texto: 'Seguir con el pedido', principal: true, alHacer: () => retirarProducto(linea) },
        { texto: 'Cancelar el pedido', alHacer: () => cancelarPorAgotado(pedido, linea) },
        { texto: 'Volver' },
      ],
    });
  }

  // Confirmación antes de cancelar un pedido bloqueado por un producto agotado.
  function preguntarCancelar(pedido, linea) {
    avisar({
      tono: 'aviso',
      titulo: `¿Cancelar el pedido #${pedido.numero}?`,
      mensaje: `${linea.nombre} está agotado. Se reembolsa y se avisa al comensal.`,
      acciones: [
        { texto: 'Sí, cancelar', principal: true, alHacer: () => cancelarPedido(pedido, linea) },
        { texto: 'Volver' },
      ],
    });
  }

  // Falta un producto: se retira del menú y el pedido sigue con lo demás.
  async function retirarProducto(linea) {
    if (await agotar(linea.productoId, true, true)) {
      informar(true, `${linea.nombre} retirado del menú`, 'El pedido sigue; avisa al comensal al entregar.');
    }
  }

  // Falta un producto y el pedido no tiene sentido sin él: se retira y se cancela con reembolso.
  async function cancelarPorAgotado(pedido, linea) {
    await agotar(linea.productoId, true, true);
    await cancelarPedido(pedido, linea);
  }

  // Cancela el pedido con reembolso porque uno de sus productos está agotado.
  async function cancelarPedido(pedido, linea) {
    canceladosAqui.current.add(pedido.pedidoId);
    const r = await llamar('POST', `/pedidos/${pedido.pedidoId}/cancelar`, { cuerpo: { motivo: 'AGOTADO' } });
    if (!r.ok) canceladosAqui.current.delete(pedido.pedidoId);
    informar(r.ok, r.ok ? `Pedido #${pedido.numero} cancelado` : 'No se pudo cancelar', r.ok ? `${linea.nombre} está agotado. Se reembolsó y se avisó al comensal.` : r.datos?.error);
    cargar();
  }

  // Entrega con el código del comensal (leído con la cámara o escrito en el campo).
  async function entregar(leido) {
    const qr = (leido ?? codigoQr).trim();
    if (!qr) return;
    const r = await llamar('POST', '/cocina/entregas', { cuerpo: { qr } });
    informar(r.ok, r.ok ? `Pedido #${r.datos.numero} entregado` : 'No se pudo entregar', r.ok ? `Entregado a ${r.datos.usuarioNombre}.` : r.datos?.error);
    setCodigoQr('');
    cargar();
  }

  function alLeerQR(texto) {
    setEscaneando(false);
    entregar(texto);
  }

  const activas = franjas.filter((f) => f.pedidos.some((p) => ['CONFIRMADO', 'EN_PREPARACION', 'LISTO'].includes(p.estado)));
  const proxima = activas.find((f) => new Date(f.inicio).getTime() + QUINCE_MIN > ahora) || activas[0];
  const pedidos = franjas.flatMap((f) => f.pedidos);
  const visibles = pedidos.filter((p) => p.estado !== 'CANCELADO' || canceladoReciente(p, ahora));
  const contar = (estado) => pedidos.filter((p) => p.estado === estado).length;
  const agotados = new Set(productos.filter((p) => !p.disponible).map((p) => p.id));

  return (
    <Marco titulo="Pantalla de Cocina" usuario={usuario} onSalir={salir} pantalla>

      <div className="columnas-cocina">
        <section className="kds" aria-label="Cola de preparación">
          <header className="kds-barra">
            <div className="kds-puesto">
              <h2>Cola de preparación</h2>
              <span className={`kds-conexion ${conexion === 'en vivo' ? 'vivo' : ''}`}>{conexion}</span>
              {proxima && (
                <span className="kds-proxima-resumen" title={Object.entries(proxima.totales).map(([n, c]) => `${c} ${n}`).join(' · ')}>
                  Próxima recogida {proxima.etiqueta}: {Object.entries(proxima.totales).map(([n, c]) => `${c} ${n}`).join(' · ') || 'sin pendientes'}
                </span>
              )}
            </div>
            <div className="kds-contadores">
              <Contador tono="nuevo" n={contar('CONFIRMADO')} texto="Nuevos" />
              <Contador tono="proceso" n={contar('EN_PREPARACION')} texto="Preparando" />
              <Contador tono="listo" n={contar('LISTO')} texto="Listos" />
              <Contador tono="entregado" n={contar('ENTREGADO')} texto="Entregados" />
            </div>
            {/* En pantallas angostas el panel de entrega queda abajo: este acceso lo deja a mano. */}
            <button className="escanear-boton solo-angosto" type="button" onClick={() => setEscaneando(true)}>
              Escanear QR para entregar
            </button>
          </header>

          <TableroCocina
            pedidos={visibles}
            ahora={ahora}
            onAvanzar={avanzar}
            onMover={mover}
            agotados={agotados}
            onSinStock={preguntarSinStock}
            onCancelar={preguntarCancelar}
          />
        </section>

        <aside className="kds-lateral">
          <PanelEntrega codigo={codigoQr} onCambiar={setCodigoQr} onEntregar={() => entregar()} onEscanear={() => setEscaneando(true)} />
          <PanelProductos productos={productos} onAgotar={agotar} />
        </aside>
      </div>

      <EscanerQR abierto={escaneando} onLeido={alLeerQR} onCerrar={() => setEscaneando(false)} />
      <AlertaPantalla alerta={alerta} pendientes={pendientes} onCerrar={cerrar} />
    </Marco>
  );
}

function Contador({ tono, n, texto }) {
  return (
    <div className={`kds-contador ${tono}`}>
      <b>{n}</b>
      <span>{texto}</span>
    </div>
  );
}
