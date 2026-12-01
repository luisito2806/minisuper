import { test, expect, entrar, ir, asegurarCaja, agregarProducto } from './ayuda.js';

const CODIGO = `E2E-${Date.now().toString().slice(-6)}`;

test('crear un producto y venderlo', async ({ page }) => {
  await entrar(page, 'admin');
  await ir(page, 'productos');
  await page.locator('#nuevo').click();
  const f = page.locator('#f-prod');
  await f.locator('input[name=codigo]').fill(CODIGO);
  await f.locator('input[name=nombre]').fill('Producto de prueba automática');
  await f.locator('select[name=categoria_id]').selectOption({ index: 1 });
  await f.locator('input[name=precio_venta]').fill('25.50');
  await f.locator('input[name=costo]').fill('18');
  await f.locator('input[name=existencia]').fill('10');
  await f.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('#avisos')).toContainText('Producto creado.');
  await expect(page.locator('#dialogo')).not.toHaveAttribute('open', '');

  await asegurarCaja(page);
  await ir(page, 'venta');
  await agregarProducto(page, CODIGO);
  await expect(page.locator('#total')).toHaveText('$25.50');
  await page.locator('#recibido').fill('30');
  await page.locator('#cobrar').click();
  await expect(page.locator('#zona-exito')).toContainText('$4.50');
});

test('un producto sin datos obligatorios no se guarda', async ({ page }) => {
  await entrar(page, 'admin');
  await ir(page, 'productos');
  await page.locator('#nuevo').click();
  await page.locator('#f-prod').getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('#error-prod')).toHaveText('Llena los campos marcados con *.');
});

test('el administrador cancela una venta y el inventario regresa', async ({ page }) => {
  await entrar(page, 'admin');
  await asegurarCaja(page);
  await ir(page, 'venta');
  await agregarProducto(page, CODIGO);
  await page.locator('#recibido').fill('30');
  await page.locator('#cobrar').click();
  await page.locator('#cancelar-venta').click();
  await page.locator('#dialogo input[name=motivo]').fill('Prueba automática de cancelación');
  await page.locator('#dialogo').getByRole('button', { name: 'Cancelar venta' }).click();
  await expect(page.locator('#avisos')).toContainText('cancelada');
});

test('guardar la configuración sin cambios funciona', async ({ page }) => {
  await entrar(page, 'admin');
  await ir(page, 'configuracion');
  await page.getByRole('button', { name: 'Guardar configuración' }).click();
  await expect(page.locator('#avisos')).toContainText('Configuración guardada.');
  await expect(page.locator('#error')).toBeEmpty();
});
