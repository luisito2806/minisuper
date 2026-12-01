// Recorre cada sección con cada rol y toca cada botón visible (uno de cada
// texto distinto), salvo los que borran, cancelan o cierran algo. Falla si
// una sección no carga o si algún botón provoca un error de JavaScript o
// un error 500 del servidor (ver ayuda.js).
import { test, expect, entrar, ir, esperarVista } from './ayuda.js';

const SECCIONES = {
  admin: ['venta', 'caja', 'ventas', 'nomina', 'productos', 'inventario', 'compras', 'proveedores', 'reportes',
    'usuarios', 'configuracion', 'cuenta'],
  cajero: ['venta', 'caja', 'ventas', 'productos', 'inventario', 'cuenta'],
};

// Botones que no se tocan aquí: cambian o borran datos de la demo, o
// sacan de la sesión. Los que sí cambian algo se prueban aparte.
const NO_TOCAR = /salir|cerrar caja|cancelar|borrar|desactivar|eliminar|usb|enviar todo|descontad|liquidar|importar|cargar|cambiar contraseña|restaurar|guardar/i;

const escapar = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function tocarBotones(page, seccion) {
  const textos = await page.locator('#vista button').evaluateAll((botones) => [...new Set(botones
    .filter((b) => b.offsetParent !== null && !b.disabled && !b.classList.contains('peligro'))
    .map((b) => b.textContent.replace(/\s+/g, ' ').trim())
    .filter(Boolean))]);
  const tocados = [];
  for (const texto of textos) {
    if (NO_TOCAR.test(texto)) continue;
    const boton = page.locator('#vista button:visible').filter({ hasText: new RegExp(`^\\s*${escapar(texto)}\\s*$`) }).first();
    if (!(await boton.count()) || !(await boton.isEnabled())) continue;
    await boton.click({ timeout: 5000 });
    await page.waitForTimeout(500);
    // Cerrar lo que haya abierto: diálogo o ventana (ticket).
    if (await page.locator('dialog#dialogo[open]').count()) await page.keyboard.press('Escape');
    for (const otra of page.context().pages()) if (otra !== page) await otra.close();
    if (!page.url().endsWith(`#${seccion}`)) await ir(page, seccion);
    else await esperarVista(page);
    tocados.push(texto);
  }
  return tocados;
}

for (const [rol, secciones] of Object.entries(SECCIONES)) {
  test.describe(`${rol}: cada sección carga y sus botones funcionan`, () => {
    for (const seccion of secciones) {
      test(seccion, async ({ page }, info) => {
        await entrar(page, rol);
        await ir(page, seccion);
        await expect(page.locator('#vista h1, #vista h2').first()).toBeVisible();
        const tocados = await tocarBotones(page, seccion);
        info.annotations.push({ type: 'botones', description: tocados.join(' | ') || '(ninguno)' });
        console.log(`[${rol} · ${seccion}] botones tocados: ${tocados.join(' | ') || '(ninguno)'}`);
      });
    }
  });
}
