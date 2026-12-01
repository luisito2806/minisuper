import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { levantar, producto, quitarCambioPendiente } from './ayuda.js';
import { prepararBaseDeDatos } from '../src/libs/sequelize.js';
import { renombrarColumna } from '../src/libs/migraciones.js';
import { MIGRACIONES } from '../src/migraciones/index.js';

let entorno;
let admin;
let cajero;

before(async () => {
  entorno = await levantar();
  admin = entorno.cliente();
  cajero = entorno.cliente();
  await admin.login('admin', 'Admin123!');
  await cajero.login('cajero', 'Cajero123!');
});

after(() => entorno.cerrar());

async function conteo() {
  const uno = async (sql) => (await entorno.db.query(sql)).rows[0].n;
  return {
    tablas: await uno("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema = 'public'"),
    indices: await uno("SELECT count(*)::int n FROM pg_indexes WHERE schemaname = 'public'"),
    restricciones: await uno(
      "SELECT count(*)::int n FROM pg_constraint c JOIN pg_namespace s ON s.oid = c.connamespace WHERE s.nspname = 'public'",
    ),
    usuarios: await uno('SELECT count(*)::int n FROM usuarios'),
    productos: await uno('SELECT count(*)::int n FROM productos'),
  };
}

// 15 tablas de los modelos (las 14 de la tienda + sesiones_web) + migraciones.
test('se crean las 16 tablas y reiniciar el servidor no duplica nada', async () => {
  const antes = await conteo();
  assert.equal(antes.tablas, 16);
  await prepararBaseDeDatos({ datosDePrueba: true }); // como un segundo arranque
  await quitarCambioPendiente(entorno.sequelize);
  assert.deepEqual(await conteo(), antes);
});

const IMPRESORA = '2026-12-01-03-impresora-y-cajon';
const aplicadas = async () => (await entorno.db.query('SELECT nombre FROM migraciones ORDER BY nombre')).rows.map((r) => r.nombre);

test('cada migración se aplica una sola vez, con respaldo antes', async () => {
  assert.deepEqual(await aplicadas(), MIGRACIONES.map((m) => m.nombre));
  let respaldos = 0;
  const antesDeActualizar = () => { respaldos += 1; };

  // Sin migraciones pendientes: ni respaldo ni cambios.
  await prepararBaseDeDatos({ antesDeActualizar });
  assert.equal(respaldos, 0);

  // Base de antes de la impresora: se aplica su migración, con respaldo antes.
  await entorno.db.query(`DELETE FROM migraciones WHERE nombre = '${IMPRESORA}'`);
  await entorno.db.query('ALTER TABLE configuracion DROP COLUMN cajon_pin');
  await prepararBaseDeDatos({ antesDeActualizar });
  assert.equal(respaldos, 1);
  assert.equal((await entorno.db.query('SELECT cajon_pin FROM configuracion')).rows[0].cajon_pin, 2);
  assert.deepEqual(await aplicadas(), MIGRACIONES.map((m) => m.nombre));

  // Si el respaldo falla, no se toca la base y el siguiente arranque lo reintenta.
  await entorno.db.query(`DELETE FROM migraciones WHERE nombre = '${IMPRESORA}'`);
  await assert.rejects(
    prepararBaseDeDatos({ antesDeActualizar: () => { throw new Error('sin pg_dump'); } }),
    /sin pg_dump/,
  );
  assert.ok(!(await aplicadas()).includes(IMPRESORA));
  await prepararBaseDeDatos({});
  assert.deepEqual(await aplicadas(), MIGRACIONES.map((m) => m.nombre));
  await quitarCambioPendiente(entorno.sequelize);
});

test('una base de la versión anterior (sin migraciones) se pone al día una vez', async () => {
  // Como la dejaba sync({ alter: true }) antes de este cambio: sin la tabla
  // migraciones y sin las columnas de la impresora.
  await entorno.db.query('DROP TABLE migraciones');
  await entorno.db.query('ALTER TABLE configuracion DROP COLUMN impresora_destino, DROP COLUMN impresora_cortar');
  let respaldos = 0;
  await prepararBaseDeDatos({ antesDeActualizar: () => { respaldos += 1; } });
  assert.equal(respaldos, 1);
  assert.deepEqual(await aplicadas(), MIGRACIONES.map((m) => m.nombre));
  const { rows } = await entorno.db.query('SELECT impresora_destino, impresora_cortar FROM configuracion');
  assert.deepEqual(rows[0], { impresora_destino: null, impresora_cortar: true });
  // Las llaves foráneas no quedan duplicadas por el sync({ alter: true }).
  const dup = await entorno.db.query(
    `SELECT count(*)::int n FROM pg_constraint WHERE contype = 'f' AND conname ~ '_fkey[0-9]+$'`);
  assert.equal(dup.rows[0].n, 0);
  await quitarCambioPendiente(entorno.sequelize);
});

test('si a la base le falta una columna de los modelos, no arranca y dice cuál', async () => {
  await entorno.db.query('ALTER TABLE configuracion DROP COLUMN impresora_cortar');
  await assert.rejects(prepararBaseDeDatos({}), /configuracion\.impresora_cortar/);
  await entorno.db.query('ALTER TABLE configuracion ADD COLUMN impresora_cortar BOOLEAN NOT NULL DEFAULT true');
  await prepararBaseDeDatos({});
  await quitarCambioPendiente(entorno.sequelize);
});

test('renombrar una columna conserva sus datos (y repetirlo no falla)', async () => {
  await entorno.db.query('CREATE TABLE prueba_renombrar (id INTEGER, viejo TEXT)');
  await entorno.db.query("INSERT INTO prueba_renombrar VALUES (1, 'dato')");
  await renombrarColumna(entorno.sequelize, 'prueba_renombrar', 'viejo', 'nuevo');
  await renombrarColumna(entorno.sequelize, 'prueba_renombrar', 'viejo', 'nuevo');
  const { rows } = await entorno.db.query('SELECT nuevo FROM prueba_renombrar');
  assert.equal(rows[0].nuevo, 'dato');
  await entorno.db.query('DROP TABLE prueba_renombrar');
});

test('quien sigue con la contraseña inicial debe cambiarla al entrar', async () => {
  // Como una instalación anterior a esta regla: nadie marcado.
  await quitarCambioPendiente(entorno.sequelize);
  await prepararBaseDeDatos({});
  const { rows } = await entorno.db.query('SELECT usuario, debe_cambiar_contrasena AS d FROM usuarios ORDER BY id');
  assert.deepEqual(rows.slice(0, 2), [{ usuario: 'admin', d: true }, { usuario: 'cajero', d: true }]);
  assert.equal((await admin.get('/api/productos')).status, 403);
  await quitarCambioPendiente(entorno.sequelize);
});

test('las reglas se cumplen aunque se inserte desde pgAdmin', async () => {
  // Fecha y folio los pone la base de datos.
  const { rows } = await entorno.db.query(
    `INSERT INTO compras (proveedor_id, usuario_id, total) VALUES (1, 1, 0) RETURNING folio, fecha`,
  );
  assert.match(rows[0].folio, /^C-\d{6}$/);
  assert.ok(rows[0].fecha);
  await assert.rejects(entorno.db.query("UPDATE productos SET unidad = 'caja' WHERE id = 1"), /productos_unidad_valida/);
  await assert.rejects(entorno.db.query("UPDATE usuarios SET rol = 'jefe' WHERE id = 1"), /usuarios_rol_valido/);
  await assert.rejects(
    entorno.db.query("INSERT INTO sesiones_caja (usuario_id, fondo_inicial) VALUES (1, 0), (1, 0)"),
    /sesiones_caja_una_abierta|unique/i,
  );
});

test('borrar (DELETE) desactiva y conserva el historial', async () => {
  const arroz = await producto(entorno.db, '7501000000011');
  assert.equal((await cajero.delete(`/api/productos/${arroz.id}`)).status, 403);
  const r = await admin.delete(`/api/productos/${arroz.id}`);
  assert.equal(r.status, 200);
  const { rows } = await entorno.db.query('SELECT activo FROM productos WHERE id = $1', [arroz.id]);
  assert.equal(rows[0].activo, false);

  const prov = await admin.delete('/api/proveedores/2');
  assert.equal(prov.datos.activo, false);
  const cat = await admin.delete('/api/categorias/6');
  assert.equal(cat.datos.activo, false);

  const yo = (await admin.get('/api/auth/yo')).datos.usuario;
  assert.equal((await admin.delete(`/api/usuarios/${yo.id}`)).status, 400);
});

test('las respuestas siguen el formato de biblioteca', async () => {
  const res = await fetch(`${entorno.base}/api/categorias`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: '' },
    body: JSON.stringify({ nombre: 'x' }),
  });
  const cuerpo = await res.json();
  assert.equal(res.status, 401);
  assert.deepEqual(Object.keys(cuerpo).sort(), ['message', 'success']);
  assert.equal(cuerpo.success, false);
});
