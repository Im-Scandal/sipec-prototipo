// S2. Catálogo e Inventario (versión mínima del prototipo).
// - Menú servido desde Redis con cache-aside (ESC-01, NR-1).
// - Reserva y liberación de stock (C3) con decremento condicional: nunca deja stock negativo.
// - Marcar producto agotado desde cocina (ESC-12) y publicar ProductoAgotado por outbox.
const path = require('path');
const { arrancar } = require('../../shared/arranque');
const { asincrono, ErrorHttp, requiereRol, soloInterno } = require('../../shared/servicio');
const { envInt } = require('../../shared/config');
const { enTransaccion } = require('../../shared/db');
const { ESQUEMA_OUTBOX, guardarEvento } = require('../../shared/outbox');
const { crearEvento } = require('../../shared/bus');
const fs = require('fs');

const TTL_MENU_S = 600;
const STOCK = envInt('STOCK_INICIAL', 1500);
const SEMILLA = [
  { id: 'p-ejecutivo', nombre: 'Almuerzo ejecutivo', descripcion: 'Sopa, seco del día, jugo y postre', precio: 14000, stock: STOCK },
  { id: 'p-vegetariano', nombre: 'Almuerzo vegetariano', descripcion: 'Sopa, plato vegetariano y jugo', precio: 13000, stock: STOCK },
  { id: 'p-sopa', nombre: 'Sopa del día', descripcion: 'Porción grande', precio: 6000, stock: STOCK },
  { id: 'p-ensalada', nombre: 'Ensalada de la casa', descripcion: 'Con pollo a la plancha', precio: 9500, stock: STOCK },
  { id: 'p-jugo', nombre: 'Jugo natural', descripcion: 'Fruta de temporada', precio: 4000, stock: STOCK },
];

const claveMenu = (cafeteriaId) => `menu:${cafeteriaId}`;

arrancar({
  servicio: 'catalogo',
  puerto: envInt('PUERTO', 3002),
  esquemas: [fs.readFileSync(path.join(__dirname, 'esquema.sql'), 'utf8'), ESQUEMA_OUTBOX],
  usaRedis: true,
  usaBus: true,
  relay: true,
  rutas: (app, { pool, redis, log }) => {
    (async () => {
      for (const p of SEMILLA) {
        await pool.query(
          'INSERT INTO productos (id, cafeteria_id, nombre, descripcion, precio, stock) VALUES ($1,1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING',
          [p.id, p.nombre, p.descripcion, p.precio, p.stock]
        );
      }
      await redis.del(claveMenu(1));
      log.info('menú de prueba listo');
    })().catch((e) => log.error('no se pudo sembrar el menú', { error: e.message }));

    const invalidarMenu = (cafeteriaId) => redis.del(claveMenu(cafeteriaId)).catch(() => {});

    // Consulta del menú (cache-aside): solo productos disponibles y con stock.
    app.get(
      '/menu/:cafeteriaId',
      asincrono(async (req, res) => {
        const cafeteriaId = parseInt(req.params.cafeteriaId, 10);
        const enCache = await redis.get(claveMenu(cafeteriaId)).catch(() => null);
        if (enCache) {
          res.set('x-cache', 'HIT');
          return res.json(JSON.parse(enCache));
        }
        const { rows } = await pool.query(
          'SELECT id, nombre, descripcion, precio FROM productos WHERE cafeteria_id = $1 AND disponible AND stock > 0 ORDER BY precio DESC',
          [cafeteriaId]
        );
        const menu = { cafeteriaId, productos: rows, generado: new Date().toISOString() };
        await redis.set(claveMenu(cafeteriaId), JSON.stringify(menu), 'EX', TTL_MENU_S).catch(() => {});
        res.set('x-cache', 'MISS');
        res.json(menu);
      })
    );

    // Paso 1 de la saga U1: reservar stock. Idempotente por pedidoId.
    app.post(
      '/internal/stock/reservas',
      soloInterno,
      asincrono(async (req, res) => {
        const { pedidoId, cafeteriaId, items } = req.body;
        if (!pedidoId || !Array.isArray(items) || items.length === 0) throw new ErrorHttp(400, 'pedidoId e items son obligatorios');
        let agotados = [];
        const reserva = await enTransaccion(pool, async (c) => {
          const previa = await c.query('SELECT lineas, estado FROM reservas_stock WHERE pedido_id = $1', [pedidoId]);
          if (previa.rows[0]) {
            if (previa.rows[0].estado !== 'RESERVADA') throw new ErrorHttp(409, 'la reserva ya fue liberada');
            return previa.rows[0].lineas;
          }
          const lineas = [];
          // Orden fijo por id para evitar interbloqueos entre reservas concurrentes.
          const ordenados = [...items].sort((a, b) => String(a.productoId).localeCompare(String(b.productoId)));
          for (const it of ordenados) {
            const cantidad = parseInt(it.cantidad, 10);
            if (!(cantidad > 0 && cantidad <= 10)) throw new ErrorHttp(400, 'cantidad inválida');
            const r = await c.query(
              `UPDATE productos SET stock = stock - $1, version = version + 1
               WHERE id = $2 AND cafeteria_id = $3 AND disponible AND stock >= $1
               RETURNING nombre, precio, stock`,
              [cantidad, it.productoId, cafeteriaId]
            );
            if (r.rowCount === 0) throw new ErrorHttp(409, 'producto sin stock suficiente', { productoId: it.productoId, motivo: 'SIN_STOCK' });
            if (r.rows[0].stock === 0) agotados.push(it.productoId);
            lineas.push({ productoId: it.productoId, nombre: r.rows[0].nombre, cantidad, precioUnitario: r.rows[0].precio });
          }
          await c.query('INSERT INTO reservas_stock (pedido_id, lineas, estado) VALUES ($1, $2, $3)', [pedidoId, JSON.stringify(lineas), 'RESERVADA']);
          return lineas;
        });
        if (agotados.length) invalidarMenu(cafeteriaId);
        res.status(201).json({ pedidoId, lineas: reserva });
      })
    );

    // Compensación de la saga: liberar el stock reservado. Idempotente.
    app.delete(
      '/internal/stock/reservas/:pedidoId',
      soloInterno,
      asincrono(async (req, res) => {
        const liberada = await enTransaccion(pool, async (c) => {
          const r = await c.query('SELECT lineas, estado FROM reservas_stock WHERE pedido_id = $1 FOR UPDATE', [req.params.pedidoId]);
          if (!r.rows[0] || r.rows[0].estado !== 'RESERVADA') return false;
          for (const l of r.rows[0].lineas) {
            await c.query('UPDATE productos SET stock = stock + $1, version = version + 1 WHERE id = $2', [l.cantidad, l.productoId]);
          }
          await c.query("UPDATE reservas_stock SET estado = 'LIBERADA', actualizado = now() WHERE pedido_id = $1", [req.params.pedidoId]);
          return true;
        });
        if (liberada) invalidarMenu(1);
        res.json({ pedidoId: req.params.pedidoId, liberada });
      })
    );

    // Productos para la pantalla de cocina y el panel administrador.
    app.get(
      '/cocina/productos',
      requiereRol('cocina', 'administrador'),
      asincrono(async (req, res) => {
        const cafeteriaId = parseInt(req.query.cafeteria || '1', 10);
        const { rows } = await pool.query('SELECT id, nombre, precio, stock, disponible FROM productos WHERE cafeteria_id = $1 ORDER BY nombre', [cafeteriaId]);
        res.json({ productos: rows });
      })
    );

    // Marcar un producto como agotado (o reponerlo) desde cocina (ESC-12).
    app.put(
      '/cocina/productos/:id/agotado',
      requiereRol('cocina', 'administrador'),
      asincrono(async (req, res) => {
        const agotado = req.body.agotado !== false;
        const reponer = parseInt(req.body.stock || '0', 10);
        const producto = await enTransaccion(pool, async (c) => {
          const r = await c.query(
            agotado
              ? 'UPDATE productos SET disponible = false, stock = 0, version = version + 1 WHERE id = $1 RETURNING id, cafeteria_id, nombre, stock, disponible'
              : 'UPDATE productos SET disponible = true, stock = stock + $2, version = version + 1 WHERE id = $1 RETURNING id, cafeteria_id, nombre, stock, disponible',
            agotado ? [req.params.id] : [req.params.id, reponer]
          );
          if (!r.rows[0]) throw new ErrorHttp(404, 'producto no encontrado');
          if (agotado) await guardarEvento(c, crearEvento('ProductoAgotado', null, { productoId: r.rows[0].id, nombre: r.rows[0].nombre, cafeteriaId: r.rows[0].cafeteria_id }));
          return r.rows[0];
        });
        await invalidarMenu(producto.cafeteria_id);
        log.info(agotado ? 'producto marcado como agotado' : 'producto repuesto', { productoId: producto.id });
        res.json(producto);
      })
    );
  },
});
