import { test, expect, entrar, ir, asegurarCaja, agregarProducto } from './ayuda.js';

/** Un producto por pieza con existencia suficiente (la demo deja algunos agotados). */
async function productoConExistencia(page) {
  const r = await page.request.get('/api/productos');
  const lista = await r.json();
  const p = lista.find((x) => x.unidad === 'pieza' && Number(x.existencia) >= 5 && x.activo !== false);
  if (!p) throw new Error('La demo no tiene productos con existencia.');
  return p;
}

test.describe('punto de venta (cajero)', () => {
  test.beforeEach(async ({ page }) => {
    await entrar(page, 'cajero');
    await asegurarCaja(page);
    await ir(page, 'venta');
  });

  test('venta en efectivo: total, cambio y venta registrada', async ({ page }) => {
    const p = await productoConExistencia(page);
    await agregarProducto(page, p.codigo);
    await expect(page.locator('#lineas tr[data-id]')).toHaveCount(1);
    await expect(page.locator('#lineas')).toContainText(p.nombre);
    await page.locator('#recibido').fill('1000');
    await expect(page.locator('#cambio')).not.toHaveText('$0.00');
    await page.locator('#cobrar').click();
    const exito = page.locator('#zona-exito');
    await expect(exito).toContainText('registrada');
    await expect(exito.locator('.folio')).toHaveText(/^V-\d{6}$/);
    // "Nueva venta" deja la pantalla lista otra vez.
    await exito.getByRole('button', { name: /Nueva venta/ }).click();
    await expect(page.locator('#lineas tr[data-id]')).toHaveCount(0);
    await expect(page.locator('#buscar')).toBeFocused();
  });

  test('cobrar sin productos o sin pagar lo suficiente muestra el error', async ({ page }) => {
    await page.locator('#cobrar').click();
    await expect(page.locator('#error-cobro')).toHaveText('Agrega al menos un producto.');
    const p = await productoConExistencia(page);
    await agregarProducto(page, p.codigo);
    await page.locator('#recibido').fill('0.50');
    await page.locator('#cobrar').click();
    await expect(page.locator('#error-cobro')).toContainText('debe cubrir el total');
  });

  test('buscar por nombre muestra opciones y se agrega al tocar una', async ({ page }) => {
    const p = await productoConExistencia(page);
    const palabra = p.nombre.split(' ')[0];
    await page.locator('#buscar').fill(palabra);
    await page.locator('#buscar').press('Enter');
    const opcion = page.locator('#resultados button:not([disabled])').first();
    if (await opcion.count()) await opcion.click(); // varias coincidencias
    await expect(page.locator('#lineas tr[data-id]').first()).toBeVisible();
  });

  test('venta a crédito con F8 y trabajador elegido de la lista', async ({ page }) => {
    const trabajadores = await (await page.request.get('/api/trabajadores')).json();
    test.skip(!trabajadores.length, 'La demo no tiene trabajadores.');
    const t = trabajadores[0];
    const p = await productoConExistencia(page);
    await agregarProducto(page, p.codigo);
    await page.keyboard.press('F8');
    await expect(page.locator('#metodo')).toHaveValue('credito');
    await page.locator('#trabajador').fill(t.nombre.slice(0, 3));
    await page.locator('#sugerencias-trabajador button', { hasText: t.nombre }).first().click();
    await expect(page.locator('#trabajador')).toHaveValue(t.nombre);
    await page.locator('#cobrar').click();
    await expect(page.locator('#zona-exito')).toContainText(`A crédito de ${t.nombre}`);
  });

  test('el ticket se abre en otra ventana con el folio', async ({ page }) => {
    const p = await productoConExistencia(page);
    await agregarProducto(page, p.codigo);
    await page.locator('#recibido').fill('1000');
    await page.locator('#cobrar').click();
    const folio = await page.locator('#zona-exito .folio').textContent();
    // window.print() se reemplaza para que la ventana no se cierre sola.
    await page.context().addInitScript(() => { window.print = () => {}; });
    const [ticket] = await Promise.all([
      page.waitForEvent('popup'),
      page.locator('#zona-exito').getByRole('button', { name: 'Imprimir ticket' }).click(),
    ]);
    await expect(ticket.locator('#ticket')).toContainText(folio);
    await expect(ticket.locator('#ticket')).toContainText('TOTAL');
    await ticket.close();
  });

  test('la venta aparece en el historial con su detalle', async ({ page }) => {
    const p = await productoConExistencia(page);
    await agregarProducto(page, p.codigo);
    await page.locator('#recibido').fill('1000');
    await page.locator('#cobrar').click();
    const folio = (await page.locator('#zona-exito .folio').textContent()).trim();
    await ir(page, 'ventas');
    const fila = page.locator('#vista tr', { hasText: folio }).first();
    await expect(fila).toBeVisible();
    await fila.getByRole('button').first().click();
    await expect(page.locator('#dialogo')).toContainText(folio);
    await expect(page.locator('#dialogo')).toContainText(p.nombre);
  });
});

test.describe('caja (cajero)', () => {
  test('registrar un ingreso lo suma al efectivo esperado', async ({ page }) => {
    await entrar(page, 'cajero');
    await asegurarCaja(page);
    const esperado = page.locator('.tarjeta.destacada .valor');
    const antes = await esperado.textContent();
    const f = page.locator('#f-mov');
    await f.locator('input[value=ingreso]').check();
    await f.locator('input[name=monto]').fill('123.45');
    await f.locator('input[name=motivo]').fill('Prueba automática de ingreso');
    await f.getByRole('button', { name: 'Registrar' }).click();
    await expect(page.locator('#vista')).toContainText('Prueba automática de ingreso');
    await expect(esperado).not.toHaveText(antes);
  });

  test('un retiro mayor al efectivo esperado se rechaza', async ({ page }) => {
    await entrar(page, 'cajero');
    await asegurarCaja(page);
    const f = page.locator('#f-mov');
    await f.locator('input[name=monto]').fill('99999999');
    await f.locator('input[name=motivo]').fill('Retiro imposible');
    await f.getByRole('button', { name: 'Registrar' }).click();
    await expect(page.locator('#error-mov')).not.toBeEmpty();
  });
});
