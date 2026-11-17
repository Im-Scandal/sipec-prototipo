CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY,
  correo TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('cliente', 'cocina', 'administrador')),
  hash_clave TEXT NOT NULL,
  creado TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS intentos_fallidos (
  correo TEXT PRIMARY KEY,
  intentos INT NOT NULL DEFAULT 0,
  bloqueado_hasta TIMESTAMPTZ
);
