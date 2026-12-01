// Impresora de tickets y cajón con una impresora térmica de red simulada:
// un servidor TCP en esta computadora que guarda lo que recibe.
import net from 'node:net';
import { test, expect, entrar, ir, asegurarCaja, agregarProducto } from './ayuda.js';

const PULSO_PIN2 = Buffer.from([0x1b, 0x70, 0x00, 25, 250]);

let impresora;
let recibido = [];

test.beforeAll(async () => {
  impresora = await new Promise((ok) => {
    const s = net.createServer((socket) => {
      const partes = [];
      socket.on('data', (d) => partes.push(d));
      socket.on('end', () => recibido.push(Buffer.concat(partes)));
    });
    s.listen(0, '127.0.0.1', () => ok(s));
  });
});

test.afterAll(() => impresora?.close());

async function trabajos(n) {
  await expect.poll(() => recibido.length, { timeout: 10000 }).toBeGreaterThanOrEqual(n);
  return recibido;
}

async function configurar(page, cambios) {
  await ir(page, 'configuracion');
  const f = page.locator('#f-config');
  await f.locator('select[name=impresora_conexion]').selectOption(cambios.conexion);
  if (cambios.destino !== undefined) await f.locator('input[name=impresora_destino]').fill(cambios.destino);
  // Sin impresora los campos quedan deshabilitados: el cajón no se toca.
  if (cambios.cajon !== undefined && cambios.conexion !== 'navegador') {
    await f.locator('input[name=cajon_abrir_efectivo]').setChecked(cambios.cajon);
  }
  await page.getByRole('button', { name: 'Guardar configuración' }).click();
  await expect(page.locator('#avisos')).toContainText('Configuración guardada.');
}

test.describe.serial('impresora de red', () => {
  test('sin impresora, los campos y botones de prueba están deshabilitados', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'configuracion');
    await expect(page.locator('select[name=impresora_conexion]')).toHaveValue('navegador');
    await expect(page.locator('#prueba-impresora')).toBeDisabled();
    await expect(page.locator('#prueba-cajon')).toBeDisabled();
  });

  test('una dirección inválida no se guarda', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'configuracion');
    await page.locator('select[name=impresora_conexion]').selectOption('red');
    await page.locator('input[name=impresora_destino]').fill('esto no es una ip!');
    await page.getByRole('button', { name: 'Guardar configuración' }).click();
    await expect(page.locator('#error')).toContainText('dirección de la impresora');
  });

  test('imprimir prueba y probar cajón antes de guardar', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'configuracion');
    await page.locator('select[name=impresora_conexion]').selectOption('red');
    await page.locator('input[name=impresora_destino]').fill(`127.0.0.1:${impresora.address().port}`);
    recibido = [];
    await page.locator('#prueba-impresora').click();
    await expect(page.locator('#avisos')).toContainText('Prueba enviada');
    await page.locator('#prueba-cajon').click();
    const [prueba, cajon] = await trabajos(2);
    expect(prueba.toString('latin1')).toContain('Prueba de impresora');
    expect(prueba.includes(PULSO_PIN2)).toBe(false);
    expect(cajon.includes(PULSO_PIN2)).toBe(true);
    await expect(page.locator('#error-impresora')).toBeEmpty();
  });

  test('al cobrar en efectivo sale el ticket y se abre el cajón', async ({ page }) => {
    await entrar(page, 'admin');
    await configurar(page, { conexion: 'red', destino: `127.0.0.1:${impresora.address().port}`, cajon: true });

    await page.locator('#salir').click();
    await page.waitForURL('**/login.html');
    await entrar(page, 'cajero');
    await asegurarCaja(page);
    await ir(page, 'venta');
    const lista = await (await page.request.get('/api/productos')).json();
    const p = lista.find((x) => x.unidad === 'pieza' && Number(x.existencia) >= 5);
    await agregarProducto(page, p.codigo);
    await page.locator('#recibido').fill('1000');
    recibido = [];
    await page.locator('#cobrar').click();
    await expect(page.locator('#estado-impresion')).toHaveText('Ticket impreso. Cajón abierto.');
    const folio = (await page.locator('#zona-exito .folio').textContent()).trim();
    const [ticket] = await trabajos(1);
    expect(ticket.toString('latin1')).toContain(folio);
    expect(ticket.includes(PULSO_PIN2)).toBe(true);

    // "Imprimir otra vez" no abre el cajón.
    recibido = [];
    await page.getByRole('button', { name: 'Imprimir otra vez' }).click();
    await expect(page.locator('#estado-impresion')).toHaveText('Ticket impreso.');
    const [copia] = await trabajos(1);
    expect(copia.includes(PULSO_PIN2)).toBe(false);
  });

  test('botón "Abrir cajón" en Caja y "Reimprimir ticket" en Ventas', async ({ page }) => {
    await entrar(page, 'cajero');
    await asegurarCaja(page);
    recibido = [];
    await page.getByRole('button', { name: 'Abrir cajón' }).click();
    await expect(page.locator('#avisos')).toContainText('Cajón abierto.');
    const [pulso] = await trabajos(1);
    expect(pulso.includes(PULSO_PIN2)).toBe(true);

    await ir(page, 'ventas');
    await page.locator('#vista tbody tr').first().getByRole('button').first().click();
    recibido = [];
    await page.locator('#reimprimir').click();
    await expect(page.locator('#avisos')).toContainText('enviado a la impresora');
    const [reimpreso] = await trabajos(1);
    expect(reimpreso.includes(PULSO_PIN2)).toBe(false);
  });

  test('impresora apagada: aviso claro, la venta queda y se puede imprimir desde el navegador', async ({ page }) => {
    await entrar(page, 'admin');
    await configurar(page, { conexion: 'red', destino: '127.0.0.1:1' });
    await asegurarCaja(page);
    await ir(page, 'venta');
    const lista = await (await page.request.get('/api/productos')).json();
    const p = lista.find((x) => x.unidad === 'pieza' && Number(x.existencia) >= 5);
    await agregarProducto(page, p.codigo);
    await page.locator('#recibido').fill('1000');
    await page.locator('#cobrar').click();
    await expect(page.locator('#zona-exito .folio')).toHaveText(/^V-\d{6}$/);
    await expect(page.locator('#estado-impresion')).toContainText('no respondió');
    await page.context().addInitScript(() => { window.print = () => {}; });
    const [ventana] = await Promise.all([
      page.waitForEvent('popup'),
      page.locator('#estado-impresion').getByRole('button', { name: 'Imprimir desde el navegador' }).click(),
    ]);
    await expect(ventana.locator('#ticket')).toContainText('TOTAL');
    await ventana.close();
  });

  test('volver a imprimir desde el navegador (sin impresora)', async ({ page }) => {
    await entrar(page, 'admin');
    await configurar(page, { conexion: 'navegador', cajon: false });
    await expect(page.locator('#prueba-impresora')).toBeDisabled();
  });
});
