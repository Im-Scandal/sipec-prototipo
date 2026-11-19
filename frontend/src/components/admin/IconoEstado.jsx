// Ícono redondo de estado: ✓ disponible, ! degradado o caído, ? desconocido.
export default function IconoEstado({ tono, grande = false }) {
  const simbolo = tono === 'ok' ? '✓' : tono === 'neutro' ? '?' : '!';
  return (
    <span className={`icono-estado ${tono}${grande ? ' grande' : ''}`} aria-hidden="true">
      {simbolo}
    </span>
  );
}
