CREATE TABLE IF NOT EXISTS franjas (
  id TEXT PRIMARY KEY,
  cafeteria_id INT NOT NULL,
  fecha DATE NOT NULL,
  inicio TIMESTAMPTZ NOT NULL,
  fin TIMESTAMPTZ NOT NULL,
  cupo_max INT NOT NULL CHECK (cupo_max >= 0)
);
CREATE INDEX IF NOT EXISTS franjas_fecha ON franjas (cafeteria_id, fecha, inicio);

CREATE TABLE IF NOT EXISTS pedidos (
  id UUID PRIMARY KEY,
  numero SERIAL,
  usuario_id TEXT NOT NULL,
  usuario_nombre TEXT NOT NULL DEFAULT '',
  cafeteria_id INT NOT NULL,
  franja_id TEXT NOT NULL REFERENCES franjas (id),
  lineas JSONB NOT NULL,
  total INT NOT NULL,
  estado TEXT NOT NULL,
  pago_estado TEXT NOT NULL DEFAULT 'SIN_PAGO',
  pago_en_caja BOOLEAN NOT NULL DEFAULT false,
  idempotency_key TEXT NOT NULL,
  qr TEXT,
  motivo_cancelacion TEXT,
  cancelado_por TEXT,
  cupo_liberado BOOLEAN NOT NULL DEFAULT false,
  compensado BOOLEAN NOT NULL DEFAULT true,
  creado TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (usuario_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS pedidos_usuario ON pedidos (usuario_id, creado DESC);
CREATE INDEX IF NOT EXISTS pedidos_estado ON pedidos (estado, creado);
CREATE INDEX IF NOT EXISTS pedidos_franja ON pedidos (franja_id);
CREATE INDEX IF NOT EXISTS pedidos_compensar ON pedidos (id) WHERE compensado = false;
