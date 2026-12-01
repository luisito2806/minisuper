// Sesiones guardadas en la base (tabla sesiones_web): sobreviven a un
// reinicio del servidor.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { SECRETO, levantar } from './ayuda.js';
import { crearApp } from '../src/app.js';
import { AlmacenSesiones } from '../src/libs/almacen-sesiones.js';

let entorno;

before(async () => {
  entorno = await levantar();
});

after(() => entorno.cerrar());

/** Otro servidor sobre la misma base, como después de reiniciar la computadora. */
async function otroServidor() {
  const app = crearApp({ secreto: SECRETO });
  const servidor = await new Promise((ok) => {
    const s = app.listen(0, () => ok(s));
  });
  const base = `http://127.0.0.1:${servidor.address().port}`;
  return {
    pedir: (ruta, cookie, metodo = 'GET') =>
      fetch(base + ruta, { method: metodo, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: metodo === 'GET' ? undefined : '{}' }),
    cerrar: () => servidor.close(),
  };
}

test('la sesión sigue activa después de reiniciar el servidor', async () => {
  const admin = entorno.cliente();
  await admin.login('admin', 'Admin123!');
  const { rows } = await entorno.db.query('SELECT count(*)::int n FROM sesiones_web');
  assert.ok(rows[0].n >= 1);

  const reiniciado = await otroServidor();
  try {
    const r = await reiniciado.pedir('/api/auth/yo', admin.cookie());
    assert.equal(r.status, 200);
    assert.equal((await r.json()).usuario.usuario, 'admin');
  } finally {
    reiniciado.cerrar();
  }
});

test('cerrar sesión la borra de la base: no sirve en ningún servidor', async () => {
  const cajero = entorno.cliente();
  await cajero.login('cajero', 'Cajero123!');
  const cookie = cajero.cookie();
  assert.equal((await cajero.post('/api/auth/logout')).status, 200);

  const reiniciado = await otroServidor();
  try {
    assert.equal((await reiniciado.pedir('/api/auth/yo', cookie)).status, 401);
  } finally {
    reiniciado.cerrar();
  }
});

test('las sesiones vencidas no sirven y se borran', async () => {
  const admin = entorno.cliente();
  await admin.login('admin', 'Admin123!');
  await entorno.db.query("UPDATE sesiones_web SET expira = now() - interval '1 minute'");
  assert.equal((await admin.get('/api/auth/yo')).status, 401);

  await entorno.db.query(
    `INSERT INTO sesiones_web (sid, datos, expira) VALUES ('vieja', '{"cookie":{}}', now() - interval '1 day')`);
  const almacen = new AlmacenSesiones({ limpiarCada: 0 });
  assert.ok((await almacen.limpiar()) >= 1);
  const { rows } = await entorno.db.query("SELECT count(*)::int n FROM sesiones_web WHERE expira <= now()");
  assert.equal(rows[0].n, 0);
});
