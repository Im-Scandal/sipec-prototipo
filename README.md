# SIPEC · Prototipo

Prototipo del **Sistema de Pedidos para Cafeterías universitarias (SIPEC)**, Grupo 3 de
Arquitectura de Software (UAN). Implementa el subconjunto de la arquitectura descrito en la
sección 2.4 del documento: el mismo estilo (microservicios con API Gateway y eventos), los
mismos elementos, interfaces y tácticas de los drivers, con una infraestructura de despliegue
simplificada (Docker Compose en lugar de Kubernetes).

## Arranque rápido

```bash
docker compose up --build -d      # primera vez: 1-2 min
# abrir http://localhost:8080
```

| Aplicación | URL | Usuario (clave `sipec123`) |
|---|---|---|
| App Comensal | http://localhost:8080/app/ | `ana@uan.edu.co`, `luis@uan.edu.co` |
| Pantalla de Cocina | http://localhost:8080/cocina/ | `cocina@uan.edu.co` |
| Monitoreo y alertas | http://localhost:8080/monitor/ | `admin@uan.edu.co` |
| Panel de administrador | http://localhost:8080/admin/ | `admin@uan.edu.co` |

El **monitor** muestra en vivo (SSE) el estado de las instancias, el circuit breaker de la
pasarela, la línea de tiempo de alertas y los rechazos de seguridad; incluye botones para
simular la caída de la pasarela y restablecerla. El **panel de administrador** edita el cupo de
las franjas (en caliente, R-04) y muestra el reporte de hora pico.

Además existen `cliente1@uan.edu.co` … `cliente800@uan.edu.co` para las pruebas de carga.

### Sin Docker

Requiere Node 20+, PostgreSQL con las bases `db_identidad`, `db_catalogo`, `db_pedidos`,
`db_pagos` y `db_cocina` (usuario `sipec`) y Redis. En este modo el bus de eventos usa Redis
Streams, así que no hace falta RabbitMQ.

```bash
npm install
./scripts/local.sh start          # logs en ./logs, detener con ./scripts/local.sh stop
```

## Correspondencia con el documento

| Documento | Dónde está en el código |
|---|---|
| API Gateway (DD-02): JWT, RBAC, limitación de tasa, balanceo | `services/gateway/index.js` |
| Heartbeat cada 5 s, retiro tras 3 latidos perdidos, ping/echo (DD-10, ESC-04) | `services/gateway/registroInstancias.js`, `shared/heartbeat.js` |
| S1 Identidad (mínimo), bloqueo tras 5 intentos | `services/identidad` |
| S2 Catálogo: menú cache-aside, reserva de stock (C3), agotados | `services/catalogo` |
| S3 Pedidos: saga ConfirmarPedido (U1), cupo atómico (C2), cancelación y compensaciones | `services/pedidos` (capas `api`, `aplicacion`, `dominio`, `infraestructura`) |
| S4 Pagos: idempotencia, circuit breaker, bulkhead, firma del webhook, reconciliación | `services/pagos` |
| PagoPort y AdaptadorPasarela (DD-09, ESC-07) | `services/pagos/infraestructura/adaptadorPasarela.js` |
| S5 Cocina: proyección por franja, SSE, entrega con QR (C4) | `services/cocina` |
| S6 Notificaciones (mínimo): avisos por SSE | `services/notificaciones` |
| Outbox transaccional (DD-05) y consumidor idempotente | `shared/outbox.js` |
| Bus de eventos: RabbitMQ con colas de quórum, ACK manual y DLQ (DD-07) | `shared/bus/rabbitmq.js` |
| Pasarela simulada con fallas configurables | `services/pasarela-simulada` |
| Monitoreo y alertas: estado de instancias y del circuito, línea de tiempo de alertas (SSE) | `services/gateway/monitor.js`, `services/gateway/index.js` (`/api/v1/admin/monitor`), `web/monitor` |
| App Comensal (≤ 5 pantallas), Pantalla de Cocina, Monitor y Panel de administrador | `web/app`, `web/cocina`, `web/monitor`, `web/admin` |

### Parámetros de las tácticas

| Táctica | Valor | Variable |
|---|---|---|
| Cupo por franja de 15 min | 40 | `CUPO_FRANJA` (y en caliente por la API de administración) |
| Timeout hacia la pasarela | 3 s | `PASARELA_TIMEOUT_MS` |
| Circuit breaker | 5 fallos en 10 s o ≥ 50 % de fallos en 10 s; semiabierto a los 30 s | `CIRCUITO_REINTENTO_MS` |
| Bulkhead hacia la pasarela | 20 llamadas concurrentes | `PASARELA_MAX_CONCURRENTES` |
| Reintentos | 2 (0,5 s y 1 s), solo errores transitorios rápidos | — |
| Reconciliación | cada 60 s, pagos pendientes con más de 30 s | `RECONCILIAR_CADA_MS`, `RECONCILIAR_TRAS_S` |
| Heartbeat | cada 5 s; retiro tras 15 s sin latidos | — |
| Limitación de tasa | 10 sol./s por usuario (ráfaga 20); 50 sol./s por IP en rutas públicas | `LIMITE_IP_POR_SEGUNDO` |
| Expiración de pedidos sin pago | 10 min | `PEDIDO_EXPIRA_MIN` |
| Ventana anti-reenvío del webhook | 5 min | — |

## Pruebas (Tabla 25 del documento)

```bash
node pruebas/e2e.js                  # flujo, PR-02, PR-03, PR-05, PR-06, PR-09, PR-11, monitor y reconciliación
node pruebas/e2e.js replica          # PR-04 (tumba y levanta pedidos-1)
node pruebas/pr01-carga.js           # PR-01: 800 usuarios, 60 pedidos/min, 10 min
k6 run pruebas/k6/pr01-carga.js      # PR-01 con k6
```

Con Docker Compose, la prueba de réplica necesita los comandos de Docker:

```bash
CMD_CAIDA="docker compose kill -s SIGKILL pedidos-1" CMD_INICIO="docker compose start pedidos-1" node pruebas/e2e.js replica
```

### Resultados obtenidos durante el desarrollo

**Con Docker Compose + RabbitMQ** (bus por defecto, 5 PostgreSQL y 2 réplicas de Pedidos, stack
recién creado): `node pruebas/e2e.js` → **61/61** (incluye el bloque `monitor`) y
`node pruebas/e2e.js replica` → **6/6**. Detección de la caída ~5 s, retiro por heartbeat ~11 s,
recuperación ~27 s, **0 errores** entre ~340 solicitudes durante la caída. Detalle en
[`PENDIENTES.md`](PENDIENTES.md).

También se ejecutó local con PostgreSQL 16 y Redis 7 reales, bus sobre Redis Streams y 2 réplicas
de Pedidos: `node pruebas/e2e.js … replica` → **60/60** (antes de añadir el bloque `monitor`).

| Prueba | Resultado |
|---|---|
| Flujo completo | Pedido confirmado 0,7 s después del pago; aviso SSE al comensal y a la cocina; QR de un solo uso |
| PR-01 (800 usuarios, 2 min) | 59,5 pedidos/min; confirmación p50 9 ms, p95 12–15 ms, p99 19 ms; 114 consultas/s; 0 pedidos perdidos; 0 errores 5xx |
| PR-02 | 60 solicitudes concurrentes, cupo 40 → exactamente 40 aceptadas, 20 con la siguiente franja; carga repartida entre las 2 réplicas |
| PR-03 | Circuito abierto en 3,0 s; pagos siguientes fallan en < 10 ms con la opción de pagar en caja; menú p95 4 ms durante la falla; cierre automático al volver la pasarela |
| PR-04 | Detección en 0,75 s (ping/echo) y retiro por heartbeat en 13 s; 615 solicitudes durante la caída, 0 errores; 0 pedidos perdidos ni duplicados; reintegración a los 27 s |
| PR-05 | 401 sin token o con token alterado; 403 por rol y por pedido ajeno; rechazos auditados; bloqueo tras 5 intentos |
| PR-06 | 150 solicitudes de pago (pares concurrentes con la misma clave y otra clave) → 50 transacciones; 100/100 webhooks falsos rechazados; reenvíos ignorados |
| PR-09 / PR-11 | Cancelación en 107 ms; reembolso y aviso en 111 ms; cupo devuelto; la cocina ve la cancelación en 117 ms; producto agotado retirado del menú |
| Reconciliación (R-06) | Pago aprobado sin webhook resuelto en 20 s (intervalo de 10 s en local) |
| Monitor | `/api/v1/admin/monitor` → 401 sin token, 403 por rol; JSON con instancias, circuito, alertas y rechazos; alerta `CIRCUITO_ABIERTO` crítica tras la caída de la pasarela |

## Diferencias con el sistema final

Las mismas de la Tabla 24 del documento: Docker Compose con réplicas fijas en lugar de
Kubernetes con autoescalado; RabbitMQ, PostgreSQL y Redis con una sola instancia (R-12
aceptado solo en el prototipo); pasarela simulada; secretos en variables de entorno; JWT
firmado con HS256 (en producción RS256). La Pantalla de Cocina se ejecuta con una réplica
porque las conexiones SSE se mantienen en memoria del servicio.

## Estructura

```
services/            un directorio por microservicio (+ gateway y pasarela simulada)
shared/              arranque, bus de eventos, outbox, heartbeat, utilidades HTTP y QR
web/                 App Comensal, Pantalla de Cocina, Monitor y Panel de administrador (HTML + JS)
pruebas/             e2e.js, pr01-carga.js, k6/ y shims/ (ver pruebas/shims/README.md)
scripts/local.sh     ejecución sin Docker
scripts/demo-reset.js  reinicio entre ensayos de la demo (pasarela normal, cupos por defecto)
docker-compose.yml   prototipo completo
DEMO.md              guion de la demo (~10 min) con comandos para PowerShell y bash
```
