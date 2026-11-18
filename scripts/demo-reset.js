// Reinicio rápido entre ensayos de la demo (multiplataforma: solo Node, sin shell).
// - Deja la pasarela simulada en modo "normal" (cierra la demo de la pasarela caída).
// - Restablece el cupo de todas las franjas de hoy al valor por defecto (CUPO_FRANJA, 40).
// No borra datos ni pedidos: solo deja el sistema listo para repetir el guion.
//
// Uso:  node scripts/demo-reset.js
// Variables (con los mismos valores por defecto que las pruebas):
//   SIPEC_URL     URL del gateway            (http://127.0.0.1:8080)
//   PASARELA_URL  URL de la pasarela simulada(http://127.0.0.1:4000)
//   CUPO_FRANJA   cupo por defecto           (40)
//   ADMIN_CORREO / ADMIN_CLAVE  credenciales del administrador
const URL_GW = process.env.SIPEC_URL || 'http://127.0.0.1:8080';
const URL_PASARELA = process.env.PASARELA_URL || 'http://127.0.0.1:4000';
const CUPO = parseInt(process.env.CUPO_FRANJA || '40', 10);
const CORREO = process.env.ADMIN_CORREO || 'admin@uan.edu.co';
const CLAVE = process.env.ADMIN_CLAVE || 'sipec123';

async function json(url, opciones) {
  const r = await fetch(url, opciones);
  const texto = await r.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { datos = texto; }
  if (!r.ok) throw new Error(`${opciones?.method || 'GET'} ${url} → ${r.status}: ${JSON.stringify(datos)}`);
  return datos;
}

async function main() {
  // 1) Pasarela en modo normal (la ruta /admin/modo de la pasarela simulada).
  try {
    await json(`${URL_PASARELA}/admin/modo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ modo: 'normal' }),
    });
    console.log('✔ pasarela en modo «normal»');
  } catch (e) {
    console.log(`✘ no se pudo restablecer la pasarela: ${e.message}`);
  }

  // 2) Cupos de hoy al valor por defecto.
  const headers = { 'content-type': 'application/json' };
  try {
    const login = await json(`${URL_GW}/api/v1/auth/login`, { method: 'POST', headers, body: JSON.stringify({ correo: CORREO, clave: CLAVE }) });
    const auth = { ...headers, authorization: `Bearer ${login.token}` };
    const { franjas } = await json(`${URL_GW}/api/v1/franjas?cafeteria=1`, { headers: auth });
    let cambiadas = 0;
    for (const f of franjas) {
      await json(`${URL_GW}/api/v1/admin/franjas/${f.id}/cupo`, { method: 'PUT', headers: auth, body: JSON.stringify({ cupoMax: CUPO }) });
      cambiadas++;
    }
    console.log(`✔ ${cambiadas} franjas de hoy con cupo ${CUPO}`);
  } catch (e) {
    console.log(`✘ no se pudieron restablecer los cupos: ${e.message}`);
  }

  console.log('\nListo para repetir la demo.');
}

main().catch((e) => {
  console.error('error inesperado:', e.message);
  process.exit(1);
});
