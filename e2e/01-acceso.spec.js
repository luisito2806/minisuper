import { test, expect, entrar, ir } from './ayuda.js';

test('contraseña incorrecta: se queda en el inicio de sesión con un mensaje', async ({ page }) => {
  await page.goto('/login.html');
  await page.locator('input[name=usuario]').fill('admin');
  await page.locator('input[name=contrasena]').fill('equivocada');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('#error')).not.toBeEmpty();
  await expect(page).toHaveURL(/login\.html/);
});

test('sin datos no intenta entrar', async ({ page }) => {
  await page.goto('/login.html');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('#error')).toHaveText('Escribe tu usuario y contraseña.');
});

test('el administrador ve todas las secciones', async ({ page }) => {
  await entrar(page, 'admin');
  const menu = await page.locator('#menu a').allTextContents();
  expect(menu).toEqual(['Vender', 'Caja', 'Ventas', 'Nómina', 'Productos', 'Inventario', 'Compras',
    'Proveedores', 'Reportes', 'Usuarios', 'Configuración']);
  await expect(page.locator('#usuario-actual')).toContainText('Administrador');
});

test('el cajero solo ve lo suyo y no puede abrir secciones de administrador', async ({ page }) => {
  await entrar(page, 'cajero');
  const menu = await page.locator('#menu a').allTextContents();
  expect(menu).toEqual(['Vender', 'Caja', 'Ventas', 'Productos', 'Inventario']);
  await page.goto('/app.html#configuracion');
  await expect(page).toHaveURL(/#venta$/);
});

test('salir cierra la sesión', async ({ page }) => {
  await entrar(page, 'cajero');
  await ir(page, 'venta');
  await page.locator('#salir').click();
  await page.waitForURL('**/login.html');
  // Sin sesión, la aplicación regresa al inicio de sesión.
  await page.goto('/app.html#venta');
  await page.waitForURL('**/login.html');
});

test('el menú del celular abre y cierra', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, 'admin');
  const boton = page.locator('#menu-boton');
  await expect(boton).toBeVisible();
  await boton.click();
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#menu a', { hasText: 'Productos' }).click();
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL(/#productos$/);
});
