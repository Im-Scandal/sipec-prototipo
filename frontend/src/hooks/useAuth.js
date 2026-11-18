import { useCallback, useState } from 'react';
import { api } from '../lib/api.js';
import { sesion } from '../lib/sesion.js';

// Sesión por rol. claveSesion separa el token de cada pantalla (cliente/cocina/admin).
export function useAuth(claveSesion, rolesPermitidos) {
  const [token, setToken] = useState(() => sesion.get(`${claveSesion}:token`));
  const [usuario, setUsuario] = useState(() => sesion.get(`${claveSesion}:usuario`));

  const entrar = useCallback(
    async (correo, clave) => {
      const r = await api('POST', '/auth/login', { cuerpo: { correo, clave } });
      if (!r.ok) return { ok: false, error: r.datos?.error || 'No se pudo ingresar.' };
      if (!rolesPermitidos.includes(r.datos.usuario.rol)) {
        return { ok: false, error: 'Tu cuenta no tiene acceso a esta pantalla.' };
      }
      sesion.set(`${claveSesion}:token`, r.datos.token);
      sesion.set(`${claveSesion}:usuario`, r.datos.usuario);
      setToken(r.datos.token);
      setUsuario(r.datos.usuario);
      return { ok: true };
    },
    [claveSesion, rolesPermitidos],
  );

  const salir = useCallback(() => {
    sesion.borrar(`${claveSesion}:token`);
    sesion.borrar(`${claveSesion}:usuario`);
    setToken(null);
    setUsuario(null);
  }, [claveSesion]);

  // Envuelve api() añadiendo el token y cerrando sesión si expira (401).
  const llamar = useCallback(
    async (metodo, ruta, opciones = {}) => {
      const r = await api(metodo, ruta, { token, ...opciones });
      if (r.estado === 401) salir();
      return r;
    },
    [token, salir],
  );

  return { token, usuario, entrar, salir, llamar };
}
