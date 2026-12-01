// "Borrar ventas de hace más de un año". La demo solo tiene cuatro semanas,
// así que esta prueba levanta su propio servidor (PostgreSQL en memoria,
// puerto 3199) con unos días de operación y mueve todas las fechas 400 días
// atrás, para que haya ventas viejas que borrar.
import { test, expect, entrar, ir, aceptarDialogos } from './ayuda.js';

const PUERTO = 3199;
test.use({ baseURL: `http://127.0.0.1:${PUERTO}` });

let servidor;
let sequelize;
let pglite;

test.beforeAll(async () => {
  test.setTimeout(3 * 60 * 1000);
  const { conectarEnMemoria } = await import('../test/ayuda-bd.js');
  ({ sequelize, pglite } = await conectarEnMemoria());
  const { prepararBaseDeDatos, models } = await import('../src/libs/sequelize.js');
  const { cargarDemostracion } = await import('../src/libs/demostracion.js');
  const { crearApp } = await import('../src/app.js');
  await prepararBaseDeDatos({ datosDePrueba: true });
  await cargarDemostracion({ dias: 3 });
  await models.Usuarios.update({ debe_cambiar_contrasena: false }, { where: {} });
  // Todo lo que pasó, 400 días antes.
  const columnas = {
    ventas: ['fecha', 'descontado_en', 'cancelada_en'],
    compras: ['fecha', 'cancelada_en'],
    movimientos_inventario: ['fecha'],
    sesiones_caja: ['abierta_en', 'cerrada_en'],
    movimientos_caja: ['fecha'],
  };
  for (const [tabla, cols] of Object.entries(columnas)) {
    await sequelize.query(`UPDATE ${tabla} SET ${cols.map((c) => `${c} = ${c} - interval '400 days'`).join(', ')}`);
  }
  await new Promise((ok) => {
    servidor = crearApp({ secreto: 'secreto-de-la-prueba-de-depuracion-0123456789' }).listen(PUERTO, '127.0.0.1', ok);
  });
});

test.afterAll(async () => {
  servidor?.close();
  await sequelize?.close();
  await pglite?.close();
});

const existencias = async (page) => Object.fromEntries(
  (await (await page.request.get('/api/productos?incluir_inactivos=1')).json()).map((p) => [p.codigo, p.existencia]));

test('borrar ventas viejas: pide escribir BORRAR, borra y no cambia las existencias', async ({ page }) => {
  await entrar(page, 'admin');
  const antes = await existencias(page);
  await ir(page, 'configuracion');
  const boton = page.locator('#depurar');
  await expect(boton).toBeEnabled();
  const porBorrar = Number(await page.locator('#depurar-info .tarjeta').nth(1).locator('.valor').textContent());
  expect(porBorrar).toBeGreaterThan(0);
  // Sin respaldos (PostgreSQL en memoria) la casilla del respaldo queda apagada.
  await expect(page.locator('#depurar-respaldo')).toBeDisabled();

  // Si no se escribe BORRAR, no se borra nada.
  aceptarDialogos(page, 'no');
  await boton.click();
  await expect(page.locator('#avisos')).toContainText('No se borró nada.');

  aceptarDialogos(page, 'BORRAR');
  await boton.click();
  await expect(page.locator('#avisos')).toContainText(/Listo: se borraron \d+ venta\(s\)/);
  await expect(boton).toBeDisabled();
  await expect(page.locator('#depurar-info .tarjeta').nth(1).locator('.valor')).toHaveText('0');
  expect(await existencias(page)).toEqual(antes);
});
