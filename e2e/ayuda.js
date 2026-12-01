// Utilidades de las pruebas de navegador.
//
// Cada prueba falla si, mientras corre, la página tiene un error de
// JavaScript, escribe un error en la consola, deja una promesa rechazada sin
// manejar (que no sea un error de la API, que la app muestra como aviso) o
// el servidor responde con un error interno (500).
import { test as base, expect } from '@playwright/test';

export { expect };

export const USUARIOS = {
  admin: ['admin', 'Admin123!'],
  cajero: ['cajero', 'Cajero123!'],
};

export const test = base.extend({
  problemas: async ({ context }, use) => {
    const lista = [];
    await context.addInitScript(() => {
      window.addEventListener('unhandledrejection', (e) => {
        const r = e.reason;
        // Los errores de la API (ErrorApi, con status) la app los muestra como aviso.
        if (!(r && typeof r === 'object' && 'status' in r)) {
          console.error(`Promesa rechazada sin manejar: ${r?.stack ?? r?.message ?? r}`);
        }
      });
    });
    const vigilar = (page) => {
      page.on('pageerror', (e) => lista.push(`Error de JavaScript en ${page.url()}: ${e.stack ?? e.message}`));
      page.on('console', (m) => {
        // "Failed to load resource" = una respuesta 4xx de la API (esperada:
        // validaciones, sin sesión…); los 5xx se revisan abajo.
        if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
          lista.push(`Error en la consola (${page.url()}): ${m.text()}`);
        }
      });
      page.on('response', (r) => {
        // 500 = error interno (un fallo del programa). 502 es la respuesta
        // esperada cuando la impresora no contesta.
        if (r.status() === 500) lista.push(`El servidor respondió ${r.status()} a ${r.request().method()} ${r.url()}`);
      });
      // confirm()/alert(): se responde "Cancelar" (ninguna prueba acepta borrar nada por accidente).
      page.on('dialog', (d) => d.dismiss().catch(() => {}));
    };
    context.on('page', vigilar);
    for (const p of context.pages()) vigilar(p);
    await use(lista);
    expect(lista, `Problemas en la página:\n${lista.join('\n')}`).toEqual([]);
  },
  page: async ({ page, problemas }, use) => {
    void problemas; // activa la vigilancia en cada prueba
    await use(page);
  },
});

/** Inicia sesión y espera a que cargue la aplicación. */
export async function entrar(page, rol) {
  const [usuario, contrasena] = USUARIOS[rol];
  await page.goto('/login.html');
  await page.locator('input[name=usuario]').fill(usuario);
  await page.locator('input[name=contrasena]').fill(contrasena);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL('**/app.html**');
  // En el celular el menú está plegado: basta con que ya exista.
  await expect(page.locator('#menu a').first()).toBeAttached();
}

/** Abre una sección (#venta, #caja, …) y espera a que termine de dibujarse. */
export async function ir(page, seccion) {
  await page.goto(`/app.html#${seccion}`);
  await esperarVista(page);
}

export async function esperarVista(page) {
  await expect(page.locator('#vista')).not.toContainText('Cargando…', { timeout: 20 * 1000 });
  // Si la sección no pudo dibujarse, la app pone el error en lugar del contenido.
  const fallo = page.locator('#vista > div > div.panel > p.error-form');
  if (await fallo.count()) throw new Error(`La sección no cargó: ${await fallo.first().textContent()}`);
}

/** Abre la caja del usuario si está cerrada (en la demo depende del día). */
export async function asegurarCaja(page) {
  await ir(page, 'caja');
  const abrir = page.locator('#f-abrir');
  if (await abrir.count()) {
    await abrir.locator('input[name=fondo_inicial]').fill('500');
    await abrir.getByRole('button', { name: 'Abrir caja' }).click();
    await expect(page.locator('#f-mov')).toBeVisible();
  }
}

/** Agrega un producto al carrito escribiendo su código y Enter. */
export async function agregarProducto(page, codigo) {
  await page.locator('#buscar').fill(codigo);
  await page.locator('#buscar').press('Enter');
  await expect(page.locator('#lineas tr[data-id]').first()).toBeVisible();
}

/**
 * Responde "Aceptar" a los confirm() de esta página (y `respuesta` a los
 * prompt()), en lugar de "Cancelar" como en el resto de las pruebas.
 */
export function aceptarDialogos(page, respuesta = '') {
  page.removeAllListeners('dialog');
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept(respuesta) : d.accept()).catch(() => {}));
}

export async function salir(page) {
  await page.locator('#salir').click();
  await page.waitForURL('**/login.html');
}

/** Elige un archivo en el selector que abre `boton` (importar de Excel). */
export async function subirArchivo(page, boton, ruta) {
  const [selector] = await Promise.all([page.waitForEvent('filechooser'), boton.click()]);
  await selector.setFiles(ruta);
}

/** Producto por su código, leído de la API con la sesión de la página. */
export async function productoPorCodigo(page, codigo) {
  const r = await page.request.get(`/api/productos/codigo/${encodeURIComponent(codigo)}`);
  return r.ok() ? r.json() : null;
}
