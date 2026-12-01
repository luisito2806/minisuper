// Formularios completos y acciones que cambian o cierran algo: proveedores
// y precios, compras (y su cancelación), trabajadores y nómina, usuarios
// (con el cambio obligatorio de contraseña y el cierre de caja), Mi cuenta,
// importar de Excel, conteo físico y USB. Usan datos propios (nombres con
// un sufijo único) para no depender de la demo ni romperla.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  test, expect, entrar, ir, asegurarCaja, agregarProducto, aceptarDialogos, salir, subirArchivo, productoPorCodigo,
} from './ayuda.js';

const SUFIJO = Date.now().toString().slice(-5);
const PROVEEDOR = `Proveedor de prueba ${SUFIJO}`;
const CODIGO = `PRV-${SUFIJO}`;
const TRABAJADOR = { numero: `T${SUFIJO}`, nombre: `Rosa Prueba ${SUFIJO}` };
const USUARIO = { usuario: `caj${SUFIJO}`, nombre: `Cajera Prueba ${SUFIJO}`, inicial: 'Inicial-123', propia: 'Propia-12345', otra: 'Otra-123456' };

let carpeta;
test.beforeAll(async () => {
  carpeta = await fs.mkdtemp(path.join(os.tmpdir(), 'minisuper-e2e-'));
});

/** Escribe un .xlsx con un renglón de encabezados y los datos. */
async function libro(nombre, encabezados, filas) {
  const wb = new ExcelJS.Workbook();
  const hoja = wb.addWorksheet('Hoja1');
  hoja.addRow(encabezados);
  for (const f of filas) hoja.addRow(f);
  const ruta = path.join(carpeta, nombre);
  await wb.xlsx.writeFile(ruta);
  return ruta;
}

test.describe.serial('formularios y acciones del administrador', () => {
  test('proveedor: alta, edición y cambio de precios de sus productos', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'proveedores');
    await page.locator('#nuevo').click();
    let f = page.locator('#f-prov');
    await f.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.locator('#error-prov')).not.toBeEmpty(); // sin nombre
    await f.locator('input[name=nombre]').fill(PROVEEDOR);
    await f.locator('input[name=telefono]').fill('4431234567');
    await f.locator('input[name=correo]').fill('ventas@proveedor.mx');
    await f.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.locator('#avisos')).toContainText('Proveedor guardado.');
    const fila = page.locator('#filas tr', { hasText: PROVEEDOR });
    await expect(fila).toBeVisible();

    await fila.getByRole('button', { name: 'Editar' }).click();
    f = page.locator('#f-prov');
    await f.locator('input[name=direccion]').fill('Calle Falsa 123');
    await f.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.locator('#avisos')).toContainText('Proveedor guardado.');

    // Un producto de este proveedor a $10.00…
    await ir(page, 'productos');
    await page.locator('#nuevo').click();
    const fp = page.locator('#f-prod');
    await fp.locator('input[name=codigo]').fill(CODIGO);
    await fp.locator('input[name=nombre]').fill(`Producto del proveedor ${SUFIJO}`);
    await fp.locator('select[name=categoria_id]').selectOption({ index: 1 });
    await fp.locator('select[name=proveedor_id]').selectOption({ label: PROVEEDOR });
    await fp.locator('input[name=precio_venta]').fill('10');
    await fp.locator('input[name=costo]').fill('6');
    await fp.locator('input[name=existencia]').fill('5');
    await fp.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.locator('#avisos')).toContainText('Producto creado.');

    // …sube 10 % desde "Ver productos y precios".
    await ir(page, 'proveedores');
    await page.locator('#filas tr', { hasText: PROVEEDOR }).getByRole('button', { name: 'Ver productos y precios' }).click();
    await expect(page.locator('#precios')).toContainText(CODIGO);
    await page.locator('#porcentaje').fill('10');
    await page.locator('#aplicar').click();
    await page.locator('#guardar-precios').click();
    await expect(page.locator('#avisos')).toContainText('Precios actualizados en 1 producto(s).');
    expect(Number((await productoPorCodigo(page, CODIGO)).precio_venta)).toBeGreaterThanOrEqual(11);
  });

  test('compra: capturar con el lector, confirmar, ver y cancelar', async ({ page }) => {
    await entrar(page, 'admin');
    aceptarDialogos(page);
    const antes = Number((await productoPorCodigo(page, CODIGO)).existencia);
    await ir(page, 'compras');
    await page.locator('#nueva').click();
    await page.locator('#proveedor').selectOption({ label: PROVEEDOR });
    await page.locator('#confirmar').click();
    await expect(page.locator('#error-compra')).toContainText('cantidad');
    // Modo escáner: dos lecturas del mismo código = 2 piezas.
    for (let i = 0; i < 2; i++) {
      await page.locator('#buscar-prod').fill(CODIGO);
      await page.locator('#buscar-prod').press('Enter');
      await expect(page.locator(`#lineas-compra tr[data-id]`)).toHaveCount(1);
    }
    await expect(page.locator('#lineas-compra input.cant')).toHaveValue('2');
    await page.locator('#lineas-compra input.costo').fill('6.50');
    await page.locator('#notas').fill(`Factura ${SUFIJO}`);
    await page.locator('#confirmar').click();
    await expect(page.locator('#avisos')).toContainText(/Compra C-\d{6} registrada/);
    expect(Number((await productoPorCodigo(page, CODIGO)).existencia)).toBe(antes + 2);

    // Detalle y cancelación: el inventario vuelve a como estaba.
    await page.locator('#filas tr', { hasText: PROVEEDOR }).first().getByRole('button', { name: 'Ver' }).click();
    const d = page.locator('#dialogo');
    await expect(d).toContainText(`Factura ${SUFIJO}`);
    await d.getByRole('button', { name: 'Cancelar compra' }).click();
    await expect(page.locator('#error-cancelar')).toContainText('motivo');
    await d.locator('input[name=motivo]').fill('Prueba automática');
    await d.getByRole('button', { name: 'Cancelar compra' }).click();
    await expect(page.locator('#avisos')).toContainText('cancelada');
    expect(Number((await productoPorCodigo(page, CODIGO)).existencia)).toBe(antes);
  });

  test('trabajador: alta, compra a crédito y liquidar solo a él en la nómina', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'nomina');
    await page.locator('#nuevo').click();
    const f = page.locator('#f-trab');
    await f.locator('input[name=numero]').fill(TRABAJADOR.numero);
    await f.locator('input[name=nombre]').fill(TRABAJADOR.nombre);
    await f.locator('input[name=area]').fill('Pruebas');
    await f.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.locator('#avisos')).toContainText('Trabajador guardado.');
    await expect(page.locator('#trabajadores')).toContainText(TRABAJADOR.nombre);

    // Compra a crédito de ese trabajador.
    await asegurarCaja(page);
    await ir(page, 'venta');
    await agregarProducto(page, CODIGO);
    await page.locator('#metodo').selectOption('credito');
    // Con el número exacto la pantalla lo elige sola, sin lista de sugerencias.
    await page.locator('#trabajador').fill(TRABAJADOR.numero);
    await expect(page.locator('#trabajador-elegido')).toContainText(`${TRABAJADOR.nombre} (núm. ${TRABAJADOR.numero})`);
    await page.locator('#cobrar').click();
    await expect(page.locator('#zona-exito')).toContainText(`A crédito de ${TRABAJADOR.nombre}`);

    // Nómina: quitar a todos, marcar solo a él y liquidar.
    await ir(page, 'nomina');
    aceptarDialogos(page);
    const fila = page.locator('#semana tr', { hasText: TRABAJADOR.nombre });
    await expect(fila).toContainText('Pendiente');
    await page.locator('#todos').uncheck();
    await expect(page.locator('#descontar-todo')).toBeDisabled();
    await fila.locator('input.sel').check();
    await expect(page.locator('#descontar-todo')).toContainText('(1 ·');
    await page.locator('#descontar-todo').click();
    await expect(page.locator('#avisos')).toContainText('marcadas como descontadas');
    await expect(page.locator('#semana tr', { hasText: TRABAJADOR.nombre })).toContainText('Descontado');
  });

  test('usuario nuevo: contraseña propia obligatoria, Mi cuenta, abrir y cerrar caja, desactivarlo', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'usuarios');
    await page.locator('#nuevo').click();
    const f = page.locator('#f-usr');
    await f.locator('input[name=nombre]').fill(USUARIO.nombre);
    await f.locator('input[name=usuario]').fill(USUARIO.usuario);
    await f.locator('select[name=rol]').selectOption('cajero');
    await f.locator('input[name=contrasena]').fill(USUARIO.inicial);
    await f.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.locator('#avisos')).toContainText('Usuario guardado.');
    await expect(page.locator('#filas')).toContainText('falta que cambie su contraseña');
    await salir(page);

    // Primera entrada: solo puede cambiar su contraseña.
    await page.locator('input[name=usuario]').fill(USUARIO.usuario);
    await page.locator('input[name=contrasena]').fill(USUARIO.inicial);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.waitForURL('**/app.html**');
    await expect(page.locator('#vista')).toContainText('Antes de continuar, cambia tu contraseña');
    await expect(page.locator('#menu a')).toHaveCount(0);
    const fp = page.locator('#f-pass');
    await fp.locator('input[name=actual]').fill(USUARIO.inicial);
    await fp.locator('input[name=nueva]').fill(USUARIO.propia);
    await fp.locator('input[name=repite]').fill('no-coincide-1');
    await fp.getByRole('button', { name: 'Cambiar contraseña' }).click();
    await expect(page.locator('#error')).toHaveText('Las contraseñas nuevas no coinciden.');
    await fp.locator('input[name=repite]').fill(USUARIO.propia);
    await fp.getByRole('button', { name: 'Cambiar contraseña' }).click();
    await expect(page.locator('#menu a').first()).toBeAttached();

    // Mi cuenta: contraseña actual equivocada, luego cambio correcto.
    await ir(page, 'cuenta');
    const fc = page.locator('#f-pass');
    await fc.locator('input[name=actual]').fill('equivocada-1');
    await fc.locator('input[name=nueva]').fill(USUARIO.otra);
    await fc.locator('input[name=repite]').fill(USUARIO.otra);
    await fc.getByRole('button', { name: 'Cambiar contraseña' }).click();
    await expect(page.locator('#error')).not.toBeEmpty();
    await fc.locator('input[name=actual]').fill(USUARIO.propia);
    await fc.locator('input[name=nueva]').fill(USUARIO.otra);
    await fc.locator('input[name=repite]').fill(USUARIO.otra);
    await fc.getByRole('button', { name: 'Cambiar contraseña' }).click();
    await expect(page.locator('#avisos')).toContainText('Contraseña actualizada.');

    // Abrir caja con $500, un ingreso de $50 y cerrar contando $550: sin diferencia.
    await asegurarCaja(page); // abre con $500
    const mov = page.locator('#f-mov');
    await mov.locator('input[value=ingreso]').check();
    await mov.locator('input[name=monto]').fill('50');
    await mov.locator('input[name=motivo]').fill('Cambio extra');
    await mov.getByRole('button', { name: 'Registrar' }).click();
    await expect(page.locator('#avisos')).toContainText('Ingreso registrado.');
    const cerrar = page.locator('#f-cerrar');
    await cerrar.getByRole('button', { name: 'Cerrar caja' }).click();
    await expect(page.locator('#error-cerrar')).toHaveText('Escribe el efectivo contado.');
    await cerrar.locator('input[name=monto_contado]').fill('550');
    await expect(page.locator('#previa')).toContainText('$550.00');
    aceptarDialogos(page);
    await cerrar.getByRole('button', { name: 'Cerrar caja' }).click();
    await expect(page.locator('#avisos')).toContainText('Caja cerrada.');
    // Al cerrar se abre el corte encima: debe cuadrar y se cierra con "Cerrar".
    const corte = page.getByRole('dialog');
    await expect(corte).toContainText('Cuadra');
    await expect(corte).toContainText('Cambio extra');
    await corte.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(corte).toBeHidden();
    await expect(page.locator('#f-abrir')).toBeVisible();
    await salir(page);

    // Con la contraseña nueva entra; el administrador lo desactiva y ya no.
    await page.locator('input[name=usuario]').fill(USUARIO.usuario);
    await page.locator('input[name=contrasena]').fill(USUARIO.otra);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.waitForURL('**/app.html**');
    await salir(page);
    await entrar(page, 'admin');
    await ir(page, 'usuarios');
    aceptarDialogos(page);
    await page.locator('#filas tr', { hasText: USUARIO.usuario }).getByRole('button', { name: 'Editar' }).click();
    await page.locator('#f-usr input[name=activo]').uncheck();
    await page.locator('#f-usr').getByRole('button', { name: 'Guardar' }).click();
    await expect(page.locator('#avisos')).toContainText('Usuario guardado.');
    await salir(page);
    await page.locator('input[name=usuario]').fill(USUARIO.usuario);
    await page.locator('input[name=contrasena]').fill(USUARIO.otra);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.locator('#error')).not.toBeEmpty();
    await expect(page).toHaveURL(/login\.html/);
  });

  test('importar productos de Excel: altas, cambios y un archivo con errores', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'productos');
    const bueno = await libro('productos.xlsx',
      ['Código', 'Nombre', 'Categoría', 'Precio venta', 'Costo', 'Unidad', 'Existencia'],
      [[`IMP-${SUFIJO}`, `Importado ${SUFIJO}`, 'Abarrotes', 15, 9, 'pieza', 4], [CODIGO, `Producto del proveedor ${SUFIJO}`, 'Abarrotes', 30, 6, 'pieza', '']]);
    await subirArchivo(page, page.locator('#importar'), bueno);
    await expect(page.locator('#avisos')).toContainText('Importación lista: 1 nuevo(s), 1 actualizado(s)');
    expect((await productoPorCodigo(page, `IMP-${SUFIJO}`)).nombre).toBe(`Importado ${SUFIJO}`);
    expect(Number((await productoPorCodigo(page, CODIGO)).precio_venta)).toBe(30);

    const malo = await libro('malo.xlsx', ['Código', 'Nombre', 'Precio venta', 'Costo'], [[`MAL-${SUFIJO}`, '', 10, 5]]);
    await subirArchivo(page, page.locator('#importar'), malo);
    await expect(page.locator('#dialogo')).toContainText('No se pudo importar');
    expect(await productoPorCodigo(page, `MAL-${SUFIJO}`)).toBeNull();
  });

  test('importar trabajadores de Excel', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'nomina');
    const ruta = await libro('trabajadores.xlsx', ['Número', 'Nombre', 'Área'], [[`I${SUFIJO}`, `Importada ${SUFIJO}`, 'Almacén']]);
    await subirArchivo(page, page.locator('#importar-trab'), ruta);
    await expect(page.locator('#avisos')).toContainText('Importación lista: 1 nuevo(s)');
    await expect(page.locator('#trabajadores')).toContainText(`Importada ${SUFIJO}`);
  });

  test('conteo físico con la hoja de Excel: descargar, llenar, cargar y aplicar', async ({ page }) => {
    await entrar(page, 'admin');
    await ir(page, 'inventario');
    aceptarDialogos(page);
    await page.locator('#abrir-conteo').click();
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.locator('#hoja-conteo').click()]);
    const hojaRuta = path.join(carpeta, 'conteo.xlsx');
    await descarga.saveAs(hojaRuta);

    // Llenar "Contado" solo en el renglón del producto de prueba: 7 piezas.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(hojaRuta);
    const hoja = wb.worksheets[0];
    let colCodigo = 0;
    let colContado = 0;
    let lleno = false;
    hoja.eachRow((row) => {
      if (!colContado) {
        row.eachCell((c, i) => {
          const t = String(c.value ?? '').toLowerCase();
          if (t.startsWith('código') || t.startsWith('codigo')) colCodigo = i;
          if (t.startsWith('contado')) colContado = i;
        });
        return;
      }
      if (String(row.getCell(colCodigo).value) === CODIGO) {
        row.getCell(colContado).value = 7;
        lleno = true;
      }
    });
    expect(lleno, 'el producto de prueba está en la hoja de conteo').toBe(true);
    await wb.xlsx.writeFile(hojaRuta);

    await subirArchivo(page, page.locator('#cargar-conteo'), hojaRuta);
    await expect(page.locator('#avisos')).toContainText('Se cargaron 1 producto(s) del archivo');
    await page.locator('#conteo-motivo').fill('Conteo de prueba automática');
    await page.locator('#aplicar-conteo').click();
    await expect(page.locator('#avisos')).toContainText(/Conteo aplicado: 1 revisados, 1 ajustados/);
    expect(Number((await productoPorCodigo(page, CODIGO)).existencia)).toBe(7);
  });

  test('copiar a USB: fuera de Windows lo dice y no deja copiar', async ({ page }) => {
    test.skip(process.platform === 'win32', 'En Windows depende de que haya una memoria conectada.');
    await entrar(page, 'admin');
    await ir(page, 'configuracion');
    await page.locator('#usb-buscar').click();
    await expect(page.locator('#usb-unidad')).toContainText('Solo disponible en Windows');
    await expect(page.locator('#usb-copiar')).toBeDisabled();
  });
});
