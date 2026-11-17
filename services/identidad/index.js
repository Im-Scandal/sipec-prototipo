// S1. Identidad (versión mínima del prototipo).
// Autentica con correo institucional y clave, emite el JWT con el rol del usuario
// y bloquea temporalmente la cuenta tras 5 intentos fallidos (ESC-05).
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { arrancar } = require('../../shared/arranque');
const { asincrono, ErrorHttp } = require('../../shared/servicio');
const { env, envInt } = require('../../shared/config');

const SECRETO_JWT = env('JWT_SECRETO', 'secreto-jwt-sipec-cambiar');
const EXPIRA = env('JWT_EXPIRA', '15m');

// Usuarios de prueba (clave para todos: sipec123).
const USUARIOS_SEMILLA = [
  { id: 'u-ana', correo: 'ana@uan.edu.co', nombre: 'Ana Rojas', rol: 'cliente' },
  { id: 'u-luis', correo: 'luis@uan.edu.co', nombre: 'Luis Pérez', rol: 'cliente' },
  { id: 'u-cocina', correo: 'cocina@uan.edu.co', nombre: 'Cocina Central', rol: 'cocina' },
  { id: 'u-admin', correo: 'admin@uan.edu.co', nombre: 'Administración', rol: 'administrador' },
];

async function sembrar(pool) {
  const hash = await bcrypt.hash('sipec123', 10);
  for (const u of USUARIOS_SEMILLA) {
    await pool.query(
      'INSERT INTO usuarios (id, correo, nombre, rol, hash_clave) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING',
      [u.id, u.correo, u.nombre, u.rol, hash]
    );
  }
  // Usuarios de carga para la prueba PR-01 (cliente1..cliente800).
  const n = envInt('USUARIOS_CARGA', 800);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM usuarios WHERE id LIKE 'carga-%'");
  if (rows[0].n < n) {
    for (let i = 1; i <= n; i += 100) {
      const valores = [];
      const params = [];
      for (let j = i; j < i + 100 && j <= n; j++) {
        params.push(`carga-${j}`, `cliente${j}@uan.edu.co`, `Cliente ${j}`, 'cliente', hash);
        const b = params.length - 5;
        valores.push(`($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`);
      }
      await pool.query(`INSERT INTO usuarios (id, correo, nombre, rol, hash_clave) VALUES ${valores.join(',')} ON CONFLICT (id) DO NOTHING`, params);
    }
  }
}

arrancar({
  servicio: 'identidad',
  puerto: envInt('PUERTO', 3001),
  esquemas: [fs.readFileSync(path.join(__dirname, 'esquema.sql'), 'utf8')],
  rutas: (app, { pool, log }) => {
    sembrar(pool).then(() => log.info('usuarios de prueba listos')).catch((e) => log.error('no se pudo sembrar', { error: e.message }));

    app.post(
      '/auth/login',
      asincrono(async (req, res) => {
        const correo = String(req.body.correo || '').trim().toLowerCase();
        const clave = String(req.body.clave || '');
        if (!correo || !clave) throw new ErrorHttp(400, 'correo y clave son obligatorios');

        const bloqueo = await pool.query('SELECT intentos, bloqueado_hasta FROM intentos_fallidos WHERE correo = $1', [correo]);
        if (bloqueo.rows[0] && bloqueo.rows[0].bloqueado_hasta && new Date(bloqueo.rows[0].bloqueado_hasta) > new Date()) {
          throw new ErrorHttp(429, 'cuenta bloqueada temporalmente por intentos fallidos');
        }
        const { rows } = await pool.query('SELECT * FROM usuarios WHERE correo = $1', [correo]);
        const u = rows[0];
        if (!u || !(await bcrypt.compare(clave, u.hash_clave))) {
          await pool.query(
            `INSERT INTO intentos_fallidos (correo, intentos) VALUES ($1, 1)
             ON CONFLICT (correo) DO UPDATE SET intentos = intentos_fallidos.intentos + 1,
               bloqueado_hasta = CASE WHEN intentos_fallidos.intentos + 1 >= 5 THEN now() + interval '5 minutes' END`,
            [correo]
          );
          log.warn('inicio de sesión fallido', { correo });
          throw new ErrorHttp(401, 'credenciales inválidas');
        }
        await pool.query('DELETE FROM intentos_fallidos WHERE correo = $1', [correo]);
        const token = jwt.sign({ sub: u.id, rol: u.rol, nombre: u.nombre }, SECRETO_JWT, { expiresIn: EXPIRA, algorithm: 'HS256' });
        res.json({ token, usuario: { id: u.id, nombre: u.nombre, rol: u.rol, correo: u.correo } });
      })
    );
  },
});
