// Guarda token y usuario por rol en sessionStorage (cada pantalla usa su clave).
export const sesion = {
  get(clave) {
    try {
      return JSON.parse(sessionStorage.getItem(clave));
    } catch {
      return null;
    }
  },
  set(clave, valor) {
    try {
      sessionStorage.setItem(clave, JSON.stringify(valor));
    } catch {
      /* sin almacenamiento */
    }
  },
  borrar(clave) {
    try {
      sessionStorage.removeItem(clave);
    } catch {
      /* sin almacenamiento */
    }
  },
};
