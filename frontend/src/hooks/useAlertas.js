import { useCallback, useState } from 'react';

// Cola de alertas a pantalla completa: se muestra una a la vez, en orden de llegada.
// Los avisos de "pedido nuevo" que se acumulan sin verse se agrupan en uno solo,
// para no tapar la pantalla cuando entran muchos pedidos seguidos.
export function useAlertas() {
  const [cola, setCola] = useState([]);

  const avisar = useCallback((alerta) => {
    setCola((actual) => {
      const ultimo = actual[actual.length - 1];
      const agrupable = alerta.tono === 'nuevo' && ultimo?.tono === 'nuevo' && actual.length > 1;
      if (!agrupable) return [...actual, alerta];
      const cantidad = (ultimo.cantidad || 1) + 1;
      const agrupada = { ...ultimo, cantidad, titulo: `${cantidad} pedidos nuevos`, mensaje: 'Ya están en la columna «Por preparar».' };
      return [...actual.slice(0, -1), agrupada];
    });
  }, []);

  const cerrar = useCallback(() => setCola((actual) => actual.slice(1)), []);

  return { alerta: cola[0] || null, pendientes: Math.max(0, cola.length - 1), avisar, cerrar };
}
