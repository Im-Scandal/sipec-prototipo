import { useEffect, useState } from 'react';

// Muestra el QR de recogida con una explicación clara de qué es y cómo se usa.
// El SVG lo firma y entrega el backend en /pedidos/:id/qr.svg (requiere el token).
export default function CodigoRecogida({ pedidoId, qr, token }) {
  const [svg, setSvg] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    let vivo = true;
    setSvg('');
    setError(false);
    fetch(`/api/v1/pedidos/${pedidoId}/qr.svg`, { headers: { authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((texto) => vivo && setSvg(texto))
      .catch(() => vivo && setError(true));
    return () => { vivo = false; };
  }, [pedidoId, token]);

  return (
    <div className="panel">
      <div className="panel-cabeza">
        <h2>Tu código de recogida</h2>
        <span className="chip ok"><span className="punto" aria-hidden="true" />Listo para usar</span>
      </div>
      <p className="muted" style={{ marginBottom: '1rem' }}>
        Muéstralo en el mostrador cuando tu pedido esté listo. La persona de cocina lo escanea
        (o escribe el código) y así confirma que eres tú quien recoge. <strong>Es de un solo uso</strong>:
        al entregarte el pedido, el código se invalida.
      </p>
      <div className="qr-marco">
        {svg ? (
          // El SVG viene del backend firmado; se inserta tal cual para mostrar el QR.
          <div className="qr-svg" aria-label="Código QR de recogida" dangerouslySetInnerHTML={{ __html: svg }} />
        ) : error ? (
          <p className="aviso-caja mal">No se pudo cargar el código. Recarga la página.</p>
        ) : (
          <p className="muted">Generando el código…</p>
        )}
      </div>
      <details style={{ marginTop: '1rem' }}>
        <summary className="muted" style={{ cursor: 'pointer' }}>¿No puedes escanear? Usa el código</summary>
        <p className="mono tenue" style={{ wordBreak: 'break-all', marginTop: '.5rem' }}>{qr}</p>
      </details>
    </div>
  );
}
