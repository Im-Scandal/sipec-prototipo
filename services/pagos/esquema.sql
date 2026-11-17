CREATE TABLE IF NOT EXISTS pagos (
  id UUID PRIMARY KEY,
  pedido_id UUID NOT NULL,
  usuario_id TEXT NOT NULL,
  monto INT NOT NULL CHECK (monto > 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  estado TEXT NOT NULL CHECK (estado IN ('CREADO','PENDIENTE','APROBADO','RECHAZADO','ERROR_PASARELA','REEMBOLSADO')),
  transaccion_id TEXT,
  creado TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Como máximo un pago activo por pedido: evita dobles cobros aunque lleguen claves distintas.
CREATE UNIQUE INDEX IF NOT EXISTS pagos_un_activo_por_pedido ON pagos (pedido_id) WHERE estado IN ('CREADO','PENDIENTE','APROBADO');
CREATE INDEX IF NOT EXISTS pagos_pendientes ON pagos (actualizado) WHERE estado = 'PENDIENTE';

-- Eventos de webhook ya recibidos (protección contra reenvío).
CREATE TABLE IF NOT EXISTS webhook_eventos (
  event_id TEXT PRIMARY KEY,
  recibido TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pista de auditoría inmutable de cada transición del pago.
CREATE TABLE IF NOT EXISTS auditoria_pagos (
  id BIGSERIAL PRIMARY KEY,
  pago_id UUID,
  evento TEXT NOT NULL,
  detalle JSONB NOT NULL DEFAULT '{}',
  creado TIMESTAMPTZ NOT NULL DEFAULT now()
);
