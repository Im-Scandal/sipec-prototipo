CREATE TABLE IF NOT EXISTS productos (
  id TEXT PRIMARY KEY,
  cafeteria_id INT NOT NULL,
  nombre TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  precio INT NOT NULL CHECK (precio > 0),
  stock INT NOT NULL CHECK (stock >= 0),
  disponible BOOLEAN NOT NULL DEFAULT true,
  version INT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reservas_stock (
  pedido_id TEXT PRIMARY KEY,
  lineas JSONB NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('RESERVADA', 'LIBERADA')),
  creado TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado TIMESTAMPTZ NOT NULL DEFAULT now()
);
