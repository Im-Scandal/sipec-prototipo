-- Proyección de lectura de los pedidos para la cocina (CQRS ligero), alimentada por eventos.
CREATE TABLE IF NOT EXISTS cola_cocina (
  pedido_id UUID PRIMARY KEY,
  numero INT NOT NULL,
  usuario_id TEXT NOT NULL,
  usuario_nombre TEXT NOT NULL DEFAULT '',
  cafeteria_id INT NOT NULL,
  franja_id TEXT NOT NULL,
  franja_inicio TIMESTAMPTZ NOT NULL,
  franja_fin TIMESTAMPTZ NOT NULL,
  lineas JSONB NOT NULL,
  total INT NOT NULL,
  estado TEXT NOT NULL,
  pago_en_caja BOOLEAN NOT NULL DEFAULT false,
  motivo_cancelacion TEXT,
  qr_usado BOOLEAN NOT NULL DEFAULT false,
  recibido TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cola_por_franja ON cola_cocina (cafeteria_id, franja_inicio);
