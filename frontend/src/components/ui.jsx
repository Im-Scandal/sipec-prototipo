import { ESTADOS } from '../lib/api.js';

// Píldora de estado o etiqueta semántica.
export function Chip({ tono = 'neutro', punto = false, children }) {
  return (
    <span className={`chip ${tono}`}>
      {punto && <span className="punto" aria-hidden="true" />}
      {children}
    </span>
  );
}

// Etiqueta del estado de un pedido, con su color.
export function EstadoPedido({ estado }) {
  const [texto, tono] = ESTADOS[estado] || [estado, 'neutro'];
  return <Chip tono={tono}>{texto}</Chip>;
}

// Caja de aviso (ok/aviso/mal/info). `aviso` es [tono, texto] o null.
export function Aviso({ aviso }) {
  if (!aviso) return null;
  const [tono, texto] = aviso;
  return (
    <div className={`aviso-caja ${tono}`} role={tono === 'mal' ? 'alert' : 'status'}>
      {texto}
    </div>
  );
}

// Formulario de ingreso reutilizable.
export function Ingreso({ titulo, correoInicial, nota, onEntrar }) {
  async function enviar(evento) {
    evento.preventDefault();
    const datos = new FormData(evento.currentTarget);
    await onEntrar(datos.get('correo'), datos.get('clave'));
  }
  return (
    <form className="panel" onSubmit={enviar} style={{ maxWidth: 420, margin: '2rem auto' }}>
      <h2>{titulo}</h2>
      <div className="campo">
        <label htmlFor="correo">Correo institucional</label>
        <input id="correo" name="correo" type="email" defaultValue={correoInicial} autoComplete="username" required />
      </div>
      <div className="campo">
        <label htmlFor="clave">Contraseña</label>
        <input id="clave" name="clave" type="password" defaultValue="sipec123" autoComplete="current-password" required />
      </div>
      <button className="btn primario bloque" type="submit">Ingresar</button>
      {nota && <p className="tenue" style={{ marginTop: '.75rem' }}>{nota}</p>}
    </form>
  );
}
