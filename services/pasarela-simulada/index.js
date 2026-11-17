// Pasarela de pagos SIMULADA (solo para el prototipo y las pruebas).
// Imita el flujo de una pasarela real: crea la transacción en PENDING y, tras una demora,
// la aprueba o la rechaza y envía un webhook firmado con HMAC-SHA256.
// Permite inyectar fallas para validar ESC-03 y ESC-06:
//   normal | lenta | caida (no responde: provoca timeouts) | error (HTTP 500) |
//   rechazar (DECLINED) | sin_webhook (aprueba pero no avisa: prueba la reconciliación)
const crypto = require('crypto');
const express = require('express');
const { env, envInt } = require('../../shared/config');
const { crearLogger } = require('../../shared/logger');
const { firmar } = require('../pagos/infraestructura/firmaWebhook');

const log = crearLogger('pasarela-simulada', 'pasarela');
const PUERTO = envInt('PUERTO', 4000);
const WEBHOOK_URL = env('WEBHOOK_URL', 'http://127.0.0.1:8080/api/v1/pagos/webhook');
const SECRETO = env('PASARELA_SECRETO_EVENTOS', 'secreto-eventos-pasarela');
const LLAVE = env('PASARELA_LLAVE_PRIVADA', 'prv_test_sipec');

const config = { modo: 'normal', latenciaMs: 80, demoraAprobacionMs: envInt('DEMORA_APROBACION_MS', 400) };
const transacciones = new Map(); // id -> transacción
const porReferencia = new Map(); // referencia -> id (idempotencia por referencia)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const app = express();
app.use(express.json());

// Administración de la simulación (no existe en una pasarela real).
app.get('/admin/modo', (req, res) => res.json(config));
app.post('/admin/modo', (req, res) => {
  Object.assign(config, req.body || {});
  log.info('modo de la pasarela cambiado', config);
  res.json(config);
});

app.get('/admin/transacciones', (req, res) => {
  const lista = [...transacciones.values()];
  res.json({ total: lista.length, transacciones: lista.slice(-100) });
});

// Inyección de fallas antes de atender cualquier llamada de la API.
app.use('/v1', async (req, res, next) => {
  if (req.get('authorization') !== `Bearer ${LLAVE}`) return res.status(401).json({ error: 'llave inválida' });
  if (config.modo === 'caida') return; // no responde: el cliente agota su timeout
  if (config.modo === 'error') return res.status(500).json({ error: 'error interno de la pasarela' });
  await esperar(config.modo === 'lenta' ? 2500 : config.latenciaMs);
  next();
});

app.post('/v1/transactions', (req, res) => {
  const { reference, amount_in_cents, currency } = req.body || {};
  if (!reference || !(amount_in_cents > 0)) return res.status(422).json({ error: 'reference y amount_in_cents son obligatorios' });
  if (porReferencia.has(reference)) return res.status(200).json({ data: transacciones.get(porReferencia.get(reference)) });
  const tx = { id: `tx_${crypto.randomUUID().slice(0, 12)}`, reference, amount_in_cents, currency: currency || 'COP', status: 'PENDING', created_at: new Date().toISOString() };
  transacciones.set(tx.id, tx);
  porReferencia.set(reference, tx.id);
  const decision = config.modo === 'rechazar' ? 'DECLINED' : 'APPROVED';
  const avisar = config.modo !== 'sin_webhook';
  setTimeout(() => finalizar(tx.id, decision, avisar), config.demoraAprobacionMs);
  res.status(201).json({ data: tx });
});

app.get('/v1/transactions/:id', (req, res) => {
  const tx = transacciones.get(req.params.id);
  if (!tx) return res.status(404).json({ error: 'no existe' });
  res.json({ data: tx });
});

app.post('/v1/transactions/:id/refund', (req, res) => {
  const tx = transacciones.get(req.params.id);
  if (!tx) return res.status(404).json({ error: 'no existe' });
  if (tx.status === 'APPROVED') tx.refunded = true;
  res.json({ data: { ...tx, refund_status: tx.refunded ? 'REFUNDED' : 'NOT_APPLICABLE' } });
});

async function finalizar(id, estado, avisar) {
  const tx = transacciones.get(id);
  tx.status = estado;
  tx.finalized_at = new Date().toISOString();
  if (!avisar) return log.info('transacción finalizada SIN webhook (modo sin_webhook)', { id, estado });
  const evento = {
    event: 'transaction.updated',
    event_id: crypto.randomUUID(),
    timestamp: Math.floor(Date.now() / 1000),
    sent_at: new Date().toISOString(),
    data: { transaction: { id: tx.id, reference: tx.reference, status: tx.status, amount_in_cents: tx.amount_in_cents } },
  };
  evento.signature = { algorithm: 'HMAC-SHA256', checksum: firmar(evento, SECRETO) };
  // Como las pasarelas reales, reintenta el webhook si el comercio no responde 200.
  for (const espera of [0, 30000]) {
    await esperar(espera);
    try {
      const r = await fetch(WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(evento), signal: AbortSignal.timeout(5000) });
      if (r.ok) return;
      log.warn('el comercio respondió error al webhook', { id, estado: r.status });
      if (r.status < 500) return;
    } catch (e) {
      log.warn('no se pudo entregar el webhook', { id, error: e.message });
    }
  }
}

app.listen(PUERTO, () => log.info('pasarela simulada escuchando', { puerto: PUERTO }));
