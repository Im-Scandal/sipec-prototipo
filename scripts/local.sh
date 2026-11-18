#!/usr/bin/env bash
# Ejecuta SIPEC sin Docker, con PostgreSQL y Redis locales.
# Requisitos: Node 20+, PostgreSQL con las bases db_identidad, db_catalogo, db_pedidos,
# db_pagos y db_cocina, y Redis. Usa el bus sobre Redis Streams (no requiere RabbitMQ).
#
#   ./scripts/local.sh start     # arranca todos los servicios en segundo plano
#   ./scripts/local.sh stop      # los detiene
#   ./scripts/local.sh restart pedidos-1   # reinicia una sola instancia
set -euo pipefail
cd "$(dirname "$0")/.."

PG=${PG_BASE:-postgres://sipec@127.0.0.1:5432}
LOGS=${LOGS:-./logs}
mkdir -p "$LOGS" .pids

export BUS=${BUS:-redis}
export REDIS_URL=${REDIS_URL:-redis://127.0.0.1:6379}
export GATEWAY_INTERNO_URL=http://127.0.0.1:8080
export CATALOGO_URL=http://127.0.0.1:3002
export PAGOS_URL=http://127.0.0.1:3004
export PASARELA_URL=http://127.0.0.1:4000
export WEBHOOK_URL=http://127.0.0.1:8080/api/v1/pagos/webhook
export RECONCILIAR_CADA_MS=${RECONCILIAR_CADA_MS:-10000}
export RECONCILIAR_TRAS_S=${RECONCILIAR_TRAS_S:-15}
# Si las librerías no están instaladas (sin npm), usa los shims de prueba.
if [ ! -d node_modules/express ]; then export NODE_PATH="$PWD/pruebas/shims/node_modules"; fi

declare -A CMD=(
  [gateway]="PUERTO=8080 node services/gateway/index.js"
  [identidad]="PUERTO=3001 DATABASE_URL=$PG/db_identidad node services/identidad/index.js"
  [catalogo]="PUERTO=3002 DATABASE_URL=$PG/db_catalogo node services/catalogo/index.js"
  [pedidos-1]="PUERTO=3003 INSTANCIA=pedidos-1 URL_PROPIA=http://127.0.0.1:3003 DATABASE_URL=$PG/db_pedidos node services/pedidos/index.js"
  [pedidos-2]="PUERTO=3013 INSTANCIA=pedidos-2 URL_PROPIA=http://127.0.0.1:3013 DATABASE_URL=$PG/db_pedidos node services/pedidos/index.js"
  [pagos]="PUERTO=3004 DATABASE_URL=$PG/db_pagos node services/pagos/index.js"
  [cocina]="PUERTO=3005 DATABASE_URL=$PG/db_cocina node services/cocina/index.js"
  [notificaciones]="PUERTO=3006 node services/notificaciones/index.js"
  [pasarela]="PUERTO=4000 node services/pasarela-simulada/index.js"
)
ORDEN=(gateway pasarela identidad catalogo pagos pedidos-1 pedidos-2 cocina notificaciones)

iniciar() {
  local n=$1
  [ -f ".pids/$n" ] && kill -0 "$(cat .pids/$n)" 2>/dev/null && { echo "$n ya está corriendo"; return; }
  nohup bash -c "${CMD[$n]}" >>"$LOGS/$n.log" 2>&1 &
  echo $! >".pids/$n"
  echo "iniciado $n (pid $!)"
}
detener() {
  local n=$1
  if [ -f ".pids/$n" ]; then
    pkill -TERM -P "$(cat .pids/$n)" 2>/dev/null || true
    kill "$(cat .pids/$n)" 2>/dev/null || true
    rm -f ".pids/$n"
    echo "detenido $n"
  fi
}

case "${1:-start}" in
  start) if [ $# -gt 1 ]; then for n in "${@:2}"; do iniciar "$n"; done; else for n in "${ORDEN[@]}"; do iniciar "$n"; done; fi ;;
  stop) if [ $# -gt 1 ]; then for n in "${@:2}"; do detener "$n"; done; else for n in "${ORDEN[@]}"; do detener "$n"; done; fi ;;
  restart) for n in "${@:2}"; do detener "$n"; iniciar "$n"; done ;;
  *) echo "uso: $0 start|stop|restart [instancia...]"; exit 1 ;;
esac
