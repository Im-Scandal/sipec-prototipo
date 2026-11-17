# Sustitutos de prueba (shims)

Estos módulos **no forman parte del prototipo**. Se crearon porque el entorno donde se
desarrolló no tenía acceso al registro de npm. Implementan solo la parte de la API de
`express`, `pg`, `ioredis`, `jsonwebtoken`, `bcryptjs`, `opossum` y `qrcode` que usa
SIPEC, y permiten ejecutar el sistema contra un PostgreSQL y un Redis reales sin instalar
dependencias.

- `pg` habla el protocolo de PostgreSQL v3 (consultas simples y extendidas con parámetros).
- `ioredis` habla RESP2 sobre TCP.

En su equipo **no se usan**: `npm install` (o `docker compose up`) instala las librerías
reales declaradas en `package.json`. Para ejecutar con los shims:

```bash
NODE_PATH=pruebas/shims/node_modules node services/gateway/index.js
```
