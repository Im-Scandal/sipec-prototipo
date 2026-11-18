# PENDIENTES – Cierre del prototipo SIPEC

> Rama de trabajo: `cierre-prototipo`. Documento vivo mientras se ejecuta `docs/PLAN.md`.

## Bloqueos / decisiones para Gisel

### `modern-web-guidance` no se pudo ejecutar
- **Qué falló:** la skill exige Node.js ≥ 22 (`npx -y modern-web-guidance@latest …`); el entorno tiene Node 20 (el proyecto apunta a Node 20).
- **Qué intenté:** no hay otra versión de Node ≥ 22 instalada (`nvm` solo tiene 20.x).
- **Decisión que sigue:** se construyeron las páginas nuevas (`web/monitor`, `web/admin`) siguiendo los patrones ya probados del repo (HTML semántico, escape con `esc()`, SSE con `EventSource`, formularios accesibles con `<label>`). Si quieres la pasada formal de la skill, hay que correrla con Node ≥ 22.

## Resultados de la Fase 0 (verificación con Docker)

Entorno: **Docker Compose + RabbitMQ** (bus por defecto, no Redis Streams) + 5 PostgreSQL, 2 réplicas de Pedidos. Stack recreado limpio (`docker compose down -v && up --build -d`).

- `node pruebas/e2e.js` → **54/54 correctas** (flujo completo, PR-05, PR-06, PR-02, PR-09/11, PR-03 y reconciliación). Reconciliación sin webhook en ~45 s.
- `docker compose kill -s SIGKILL pedidos-1` + `docker compose start pedidos-1` (PR-04) → **6/6 correctas**:
  - Detección de la falla (ping/echo + error de conexión): **~5 s** (≤ 15 s exigido).
  - Retiro por heartbeat (3 latidos perdidos): **~11–12 s** desde la caída.
  - Recuperación completa (reintegración al balanceo): **~27 s** (≤ 5 min exigido).
  - Apertura del circuito (PR-03): detección ~3 s, pagos siguientes fallan en < 1 s; cierre al volver la pasarela ~30 s.
  - **0 solicitudes fallidas** entre ~340 durante la caída (reintento en la otra réplica), 0 pedidos pagados perdidos, 0 duplicados en cocina.

> **Nota:** correr `flujo`/`replica` varias veces seguidas contra el mismo stack agota el stock y el cupo de las franjas (datos de prueba), lo que hace fallar corridas posteriores por `SIN_STOCK`. La validación oficial se mide sobre un stack **recién creado** (`down -v && up --build -d`) corriendo la suite una vez. Para repetir, recrear el stack o usar `scripts/demo-reset.js`.

### Correcciones hechas en la Fase 0
1. **`pruebas/e2e.js` no corría en Windows nativo:** la prueba `replica` forzaba `shell: '/bin/bash'` en `execSync`, que no existe en Windows. Ahora se usa `/bin/bash` solo si está presente y, si no, la consola por defecto del sistema. No cambia la lógica de la prueba.
2. **La prueba `replica` fallaba con Docker (no con el modo local):** al matar una réplica con SIGKILL aparecían errores 503/504. Tres causas y sus arreglos, sin tocar ningún parámetro de las tácticas (heartbeat 5 s, retiro 15 s, etc.):
   - El ping/echo del gateway consultaba `/health` en serie; una réplica caída (DNS/conexión lenta hasta el timeout) retrasaba el chequeo de las demás y las marcaba "no sanas" por error. → Ahora los pings corren **en paralelo** y un solo timeout no retira a una réplica sana (se exigen 2 seguidos; la caída real se detecta igual por el error de conexión del proxy).
   - El balanceador (`elegir`) podía quedarse sin candidatas durante ese instante y devolver 503. → Ahora, si no hay réplicas "sanas", usa como respaldo cualquier réplica **no retirada** (el heartbeat es la señal fuerte); el proxy reintenta en otra si de verdad no responde.
   - Una solicitud ya enviada a la réplica que se mata quedaba colgada hasta el timeout de 10 s y devolvía 504 sin reintentar. → Ahora `ETIMEDOUT` (sin respuesta aún) se trata como falla de conexión: se marca la réplica caída y se **reintenta en otra** (los servicios lo aceptan por la Idempotency-Key, DD-08).
   - Infra: `UV_THREADPOOL_SIZE=16` en el gateway para que las resoluciones DNS fallidas de una réplica caída no saturen el pool de hilos de Node.
   - **Resultado:** de 19–271 errores a **0 errores** en la caída, de forma estable en varias corridas.

## Estado por fase

- Fase 0 – Preparación y verificación con Docker: **hecha** (e2e 54/54, replica 6/6).
- Fase 1 – Alertas y monitoreo: **hecha** (backend + `web/monitor`; e2e con bloque `monitor` → 61/61).
- Fase 2 – Panel de administrador: pendiente.
- Fase 3 – Guion de la demo: pendiente.
- Fase 4 – Pulido visual: pendiente.
- Fase 5 – Documentación: pendiente.

### Verificación visual pendiente (para Gisel, antes de la demo)
No había automatización de navegador (Playwright/Puppeteer) en el entorno y el proyecto prohíbe
añadir tooling de frontend. El backend del monitor está cubierto por el bloque `monitor` del e2e
(401/403, 4 claves, alerta `CIRCUITO_ABIERTO`) y la página replica el patrón SSE ya probado de
cocina. Falta la comprobación **visual** del criterio de aceptación de la Fase 1: con el monitor
abierto, `docker compose stop pedidos-1` debe mostrar la alerta de retiro en ≤ 15 s sin recargar, y
`start` la reintegración con su duración. El guion de `DEMO.md` incluye estos pasos.
