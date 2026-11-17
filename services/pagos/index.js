// S4. Servicio de Pagos. Única frontera de SIPEC hacia la pasarela externa.
const fs = require('fs');
const path = require('path');
const { arrancar } = require('../../shared/arranque');
const { env, envInt } = require('../../shared/config');
const { asincrono, soloInterno } = require('../../shared/servicio');
const { ESQUEMA_OUTBOX } = require('../../shared/outbox');
const { crearAdaptadorPasarelaSimulada } = require('./infraestructura/adaptadorPasarela');
const { crearCasosDeUso } = require('./aplicacion/casosDeUso');

let casos;
let pasarela;

arrancar({
  servicio: 'pagos',
  puerto: envInt('PUERTO', 3004),
  esquemas: [fs.readFileSync(path.join(__dirname, 'esquema.sql'), 'utf8'), ESQUEMA_OUTBOX],
  usaBus: true,
  relay: true,
  rutas: (app, { pool, log }) => {
    pasarela = crearAdaptadorPasarelaSimulada({ log });
    casos = crearCasosDeUso({ pool, pasarela, secretoWebhook: env('PASARELA_SECRETO_EVENTOS', 'secreto-eventos-pasarela'), log });

    app.post('/internal/pagos', soloInterno, asincrono(async (req, res) => res.status(201).json(await casos.registrarPago(req.body || {}))));
    app.post('/internal/pagos/:pedidoId/reembolso', soloInterno, asincrono(async (req, res) => res.json(await casos.reembolsar(req.params.pedidoId))));
    app.get('/internal/pagos/circuito', soloInterno, (req, res) => res.json(pasarela.estadoCircuito()));
    // Webhook público (el gateway lo enruta sin JWT); la seguridad es la firma.
    app.post('/pagos/webhook', asincrono(async (req, res) => res.json(await casos.procesarWebhook(req.body))));
  },
  tareas: ({ log }) => {
    const cada = envInt('RECONCILIAR_CADA_MS', 60000);
    const antiguedad = envInt('RECONCILIAR_TRAS_S', 30);
    const t = setInterval(() => casos.reconciliar(antiguedad).catch((e) => log.warn('reconciliación fallida', { error: e.message })), cada);
    return [() => clearInterval(t)];
  },
});
