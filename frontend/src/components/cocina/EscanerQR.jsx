import { useEffect, useRef, useState } from 'react';

const CADA_MS = 200; // frecuencia de lectura de la cámara
const ANCHO_LECTURA = 640; // se reduce la imagen para que jsQR lea rápido en celulares

// Crea la función que lee un QR de un cuadro de video. Usa el detector nativo del
// navegador si existe (Chrome, Android) y si no, jsQR (Safari / iPhone), cargado solo aquí.
async function crearLector() {
  if ('BarcodeDetector' in window) {
    const formatos = await window.BarcodeDetector.getSupportedFormats();
    if (formatos.includes('qr_code')) {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      return async (video) => (await detector.detect(video))[0]?.rawValue || null;
    }
  }
  const { default: jsQR } = await import('jsqr');
  const lienzo = document.createElement('canvas');
  const ctx = lienzo.getContext('2d', { willReadFrequently: true });
  return async (video) => {
    const escala = Math.min(1, ANCHO_LECTURA / video.videoWidth);
    lienzo.width = Math.round(video.videoWidth * escala);
    lienzo.height = Math.round(video.videoHeight * escala);
    ctx.drawImage(video, 0, 0, lienzo.width, lienzo.height);
    const { data } = ctx.getImageData(0, 0, lienzo.width, lienzo.height);
    return jsQR(data, lienzo.width, lienzo.height, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}

function mensajeError(e) {
  if (e?.name === 'NotAllowedError') return 'No hay permiso para usar la cámara. Actívalo en el navegador y vuelve a intentarlo.';
  if (e?.name === 'NotFoundError') return 'Este dispositivo no tiene cámara disponible.';
  if (!window.isSecureContext) return 'La cámara solo funciona en una página segura (https).';
  return 'No se pudo abrir la cámara.';
}

// Escáner del código de recogida con la cámara. Al leer un código llama a onLeido(texto).
export default function EscanerQR({ abierto, onLeido, onCerrar }) {
  const dialogo = useRef(null);
  const video = useRef(null);
  const [error, setError] = useState('');
  // El callback se guarda en un ref para no reiniciar la cámara cuando la pantalla se vuelve a dibujar.
  const alLeer = useRef(onLeido);
  alLeer.current = onLeido;

  useEffect(() => {
    const d = dialogo.current;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return undefined;
    let activo = true;
    let flujo = null;
    let temporizador = null;
    setError('');

    async function iniciar() {
      try {
        flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (!activo) return;
        video.current.srcObject = flujo;
        await video.current.play();
        const leer = await crearLector();
        const ciclo = async () => {
          if (!activo) return;
          const texto = video.current.readyState >= 2 ? await leer(video.current).catch(() => null) : null;
          if (texto && activo) {
            activo = false;
            alLeer.current(texto.trim());
            return;
          }
          temporizador = setTimeout(ciclo, CADA_MS);
        };
        ciclo();
      } catch (e) {
        if (activo) setError(mensajeError(e));
      }
    }

    iniciar();
    return () => {
      activo = false;
      clearTimeout(temporizador);
      flujo?.getTracks().forEach((t) => t.stop());
    };
  }, [abierto]);

  return (
    <dialog
      ref={dialogo}
      className="escaner"
      onCancel={(e) => { e.preventDefault(); onCerrar(); }}
      aria-labelledby="escaner-titulo"
    >
      <div className="escaner-cabeza">
        <h2 id="escaner-titulo">Escanear código de recogida</h2>
        <button className="escaner-cerrar" type="button" onClick={onCerrar} aria-label="Cerrar escáner">×</button>
      </div>
      <div className="escaner-visor">
        <video ref={video} muted playsInline aria-hidden="true" />
        {!error && <span className="escaner-marco" aria-hidden="true" />}
        {error && <p className="escaner-error" role="alert">{error}</p>}
      </div>
      <p className="escaner-pista">Apunta la cámara al código QR que muestra el comensal en su celular.</p>
    </dialog>
  );
}
