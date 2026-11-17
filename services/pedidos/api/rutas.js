// Capa api del Servicio de Pedidos: controladores REST y verificación de propiedad.
const QRCode = require('qrcode');
const { asincrono, requiereRol, ErrorHttp } = require('../../../shared/servicio');

function registrarRutas(app, { casos, franjas, pool }) {
  // Franjas con cupo y franja sugerida (ESC-02, ESC-08).
  app.get(
    '/franjas',
    requiereRol('cliente', 'cocina', 'administrador'),
    asincrono(async (req, res) => {
      res.json(await franjas.listar(parseInt(req.query.cafeteria || '1', 10), req.query.fecha || undefined));
    })
  );

  // Crear pedido (reserva de stock y cupo). Responde 202 en PENDIENTE_PAGO.
  app.post(
    '/pedidos',
    requiereRol('cliente'),
    asincrono(async (req, res) => {
      const r = await casos.crearPedido(req.usuario, req.body || {}, req.get('idempotency-key'));
      res.status(r.estado).json(r.pedido);
    })
  );

  app.get(
    '/pedidos',
    requiereRol('cliente'),
    asincrono(async (req, res) => {
      const { rows } = await pool.query(`${casos.SELECT_PEDIDO} WHERE p.usuario_id = $1 ORDER BY p.creado DESC LIMIT 20`, [req.usuario.id]);
      res.json({ pedidos: rows.map(casos.aDto) });
    })
  );

  // Consulta con verificación de propiedad del recurso (R-10, ESC-05).
  app.get(
    '/pedidos/:id',
    requiereRol('cliente', 'cocina', 'administrador'),
    asincrono(async (req, res) => {
      const p = await casos.cargar(pool, req.params.id).catch(() => null);
      if (!p) throw new ErrorHttp(404, 'pedido no encontrado');
      if (req.usuario.rol === 'cliente' && p.usuario_id !== req.usuario.id) throw new ErrorHttp(403, 'el pedido pertenece a otro usuario');
      res.json(casos.aDto(p));
    })
  );

  app.get(
    '/pedidos/:id/qr.svg',
    requiereRol('cliente'),
    asincrono(async (req, res) => {
      const p = await casos.cargar(pool, req.params.id).catch(() => null);
      if (!p || p.usuario_id !== req.usuario.id) throw new ErrorHttp(404, 'pedido no encontrado');
      const dto = casos.aDto(p);
      if (!dto.qr) throw new ErrorHttp(409, 'el pedido aún no tiene código QR');
      res.type('image/svg+xml').send(await QRCode.toString(dto.qr, { type: 'svg', margin: 1, width: 220 }));
    })
  );

  app.post(
    '/pedidos/:id/pagar',
    requiereRol('cliente'),
    asincrono(async (req, res) => {
      res.status(202).json(await casos.pagar(req.usuario, req.params.id, req.get('idempotency-key')));
    })
  );

  app.post(
    '/pedidos/:id/pago-en-caja',
    requiereRol('cliente'),
    asincrono(async (req, res) => {
      res.json(await casos.pagarEnCaja(req.usuario, req.params.id));
    })
  );

  // Cancelación por el comensal o por cocina (motivo AGOTADO).
  app.post(
    '/pedidos/:id/cancelar',
    requiereRol('cliente', 'cocina', 'administrador'),
    asincrono(async (req, res) => {
      res.json(await casos.cancelar(req.usuario, req.params.id, (req.body && req.body.motivo) || null));
    })
  );

  // Administración: cupo por franja sin redespliegue (R-04) y reporte de hora pico.
  app.put(
    '/admin/franjas/:id/cupo',
    requiereRol('administrador'),
    asincrono(async (req, res) => {
      const cupoMax = parseInt(req.body.cupoMax, 10);
      if (!(cupoMax >= 0 && cupoMax <= 5000)) throw new ErrorHttp(400, 'cupoMax debe estar entre 0 y 5000');
      const r = await franjas.cambiarCupo(req.params.id, cupoMax);
      if (!r) throw new ErrorHttp(404, 'franja no encontrada');
      res.json(r);
    })
  );

  app.get(
    '/admin/reporte-hora-pico',
    requiereRol('administrador'),
    asincrono(async (req, res) => {
      const fecha = req.query.fecha || franjas.hoyBogota();
      const { rows } = await pool.query(
        `SELECT f.id AS franja, f.inicio, f.cupo_max,
                count(p.id) FILTER (WHERE p.estado NOT IN ('CANCELADO','EXPIRADO'))::int AS activos,
                count(p.id) FILTER (WHERE p.estado = 'ENTREGADO')::int AS entregados,
                count(p.id) FILTER (WHERE p.estado = 'CANCELADO')::int AS cancelados,
                coalesce(sum(p.total) FILTER (WHERE p.pago_estado IN ('APROBADO','CAJA')), 0)::int AS ventas
         FROM franjas f LEFT JOIN pedidos p ON p.franja_id = f.id
         WHERE f.fecha = $1 GROUP BY f.id ORDER BY f.inicio`,
        [fecha]
      );
      res.json({ fecha, franjas: rows });
    })
  );
}

module.exports = { registrarRutas };
