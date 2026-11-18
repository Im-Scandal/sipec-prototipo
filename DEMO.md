# Guion de la demo – Prototipo SIPEC (~10 min)

Demostración de **funcionamiento inicial, continuidad, alertas y disponibilidad** con Docker.
Los comandos vienen en dos versiones: **PowerShell (Windows)** y **bash**. Son equivalentes.

## 0. Antes de empezar

Levantar el sistema y comprobar que todo está arriba.

**PowerShell**
```powershell
cd codigo
docker compose up --build -d
docker compose ps
```

**bash**
```bash
cd codigo
docker compose up --build -d
docker compose ps
```

Abrir cuatro pestañas del navegador en:

| Pestaña | URL | Usuario |
|---|---|---|
| App Comensal | http://localhost:8080/app/ | `ana@uan.edu.co` |
| Pantalla de Cocina | http://localhost:8080/cocina/ | `cocina@uan.edu.co` |
| Monitoreo y alertas | http://localhost:8080/monitor/ | `admin@uan.edu.co` |
| Panel de administrador | http://localhost:8080/admin/ | `admin@uan.edu.co` |

Clave de todos: `sipec123`. El monitor debe mostrar las instancias en verde («Disponible») y el circuito **Cerrado**.

> Para repetir la demo desde cero más tarde: `node scripts/demo-reset.js` (deja la pasarela normal y los cupos en 40).

---

## 1. Funcionamiento inicial (3 min)

Con la App Comensal, la Cocina y el Monitor a la vista:

1. En la **App Comensal** (Ana): elegir productos, confirmar la franja sugerida y **pagar**.
2. El pago se aprueba por el webhook firmado → el pedido pasa a **CONFIRMADO** con su **QR**.
3. En la **Pantalla de Cocina** aparece el pedido **al instante por SSE**, sin recargar. Pasarlo a *Preparar* → *Listo*.
4. En la cocina, **entregar con el QR** (pegar el código del comensal). El QR vale una sola vez.

Mensaje clave: el total lo calcula el servidor, el pago es idempotente y todo el flujo es por eventos.

---

## 2. Disponibilidad y alertas (3 min)

Tumbar una réplica de Pedidos y verlo en el monitor **sin recargar**.

**PowerShell**
```powershell
docker compose stop pedidos-1
```

**bash**
```bash
docker compose stop pedidos-1
```

En el **Monitor**:
- En **≤ 15 s** aparece la alerta crítica de retiro: *«pedidos-1 retirada del balanceo…»* y la tarjeta de `pedidos-1` se pone en rojo. Sale el **banner** de alerta crítica.
- Hacer **otro pedido** en la App Comensal: lo atiende `pedidos-2` (el sistema sigue disponible).

Levantar la réplica:

**PowerShell / bash**
```bash
docker compose start pedidos-1
```

- En el monitor aparece la **reintegración** con su **duración fuera de servicio**, y la tarjeta vuelve a verde. El banner desaparece.

---

## 3. Continuidad ante la caída de la pasarela (3 min)

Todo desde el navegador, en el **Monitor** (sección «Pasarela de pagos»):

1. Pulsar **«Simular pasarela caída»**.
2. En la **App Comensal**, intentar **pagar** un pedido nuevo: el sistema ofrece **pagar en caja** (degradación), no se cuelga.
3. En el **Monitor**, el circuito pasa a **Abierto** (alerta crítica `CIRCUITO_ABIERTO`): los siguientes pagos fallan rápido.
4. El comensal **paga en caja** y la **Cocina** lo ve marcado como «Pago en caja».
5. Pulsar **«Restablecer pasarela»**. A los **~30 s** el circuito vuelve a **Cerrado** (`CIRCUITO_CERRADO`) y los pagos continúan.

---

## 4. Cierre (1 min)

- En el **Monitor**, mostrar los **rechazos de seguridad recientes** (401/403 de la auditoría del gateway).
- Mencionar los resultados de las pruebas con Docker: **e2e 61/61** y **PR-04 (caída de réplica) 6/6**, con detección ~5 s, retiro ~11 s y recuperación ~27 s (ver `PENDIENTES.md`).

> Opcional, mostrar el **Panel de administrador**: cambiar el cupo de una franja y ver que se refleja al instante en la App Comensal (R-04), sin reiniciar nada.

---

## Apéndice – Comandos útiles

**Ver alertas y el circuito en los logs**

```bash
docker compose logs -f gateway pagos
```

**Correr las pruebas (opcional, en vivo)**

PowerShell:
```powershell
node pruebas/e2e.js
$env:CMD_CAIDA="docker compose kill -s SIGKILL pedidos-1"; $env:CMD_INICIO="docker compose start pedidos-1"; node pruebas/e2e.js replica
```

bash:
```bash
node pruebas/e2e.js
CMD_CAIDA="docker compose kill -s SIGKILL pedidos-1" CMD_INICIO="docker compose start pedidos-1" node pruebas/e2e.js replica
```

> Las pruebas consumen stock y cupos. Para dejar el sistema limpio tras ensayar, recrear el stack
> (`docker compose down -v && docker compose up --build -d`) o correr `node scripts/demo-reset.js`.

**Apagar todo**

```bash
docker compose down
```
