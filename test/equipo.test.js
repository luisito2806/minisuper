// Impresora de tickets (ESC/POS) y cajón de dinero. La impresora "de red"
// se simula con un servidor TCP que guarda lo que recibe.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { levantar, producto } from './ayuda.js';
import { TicketEscPos, ajustar, codificar, pulsoCajon } from '../src/libs/escpos.js';
import { ticketDeVenta } from '../src/services/equipo.service.js';

const PULSO_PIN2 = Buffer.from([0x1b, 0x70, 0x00, 25, 250]);
const PULSO_PIN5 = Buffer.from([0x1b, 0x70, 0x01, 25, 250]);
const CORTE = Buffer.from([0x1d, 0x56, 0x42, 0x03]);

let entorno;
let admin;
let cajero;
let impresora;
let recibido = [];

/** Impresora térmica de red falsa (puerto aleatorio). */
function impresoraFalsa() {
  return new Promise((ok) => {
    const servidor = net.createServer((socket) => {
      const partes = [];
      socket.on('data', (d) => partes.push(d));
      socket.on('end', () => recibido.push(Buffer.concat(partes)));
    });
    servidor.listen(0, '127.0.0.1', () => ok(servidor));
  });
}

/** Espera a que la impresora falsa termine de recibir n trabajos. */
async function trabajos(n) {
  for (let i = 0; i < 50 && recibido.length < n; i++) await new Promise((r) => setTimeout(r, 20));
  return recibido;
}

const textoDe = (buffer) => buffer.toString('latin1');

before(async () => {
  entorno = await levantar();
  admin = entorno.cliente();
  cajero = entorno.cliente();
  await admin.login('admin', 'Admin123!');
  await cajero.login('cajero', 'Cajero123!');
  impresora = await impresoraFalsa();
});

after(async () => {
  impresora.close();
  await entorno.cerrar();
});

describe('comandos ESC/POS', () => {
  test('las letras del español salen en la página de códigos PC850', () => {
    assert.deepEqual(codificar('ñÑáéíóú¿¡'), [0xa4, 0xa5, 0xa0, 0x82, 0xa1, 0xa2, 0xa3, 0xa8, 0xad]);
    assert.deepEqual(codificar('ç—'), [0x63, 0x2d]); // sin equivalente: se aproxima
  });

  test('el texto se corta por palabras al ancho del papel', () => {
    assert.deepEqual(ajustar('Refresco de cola sabor original 600 ml', 16), ['Refresco de cola', 'sabor original', '600 ml']);
    const t = new TicketEscPos({ columnas: 32 });
    t.par('Arroz 1 kg', '$32.00');
    const renglon = textoDe(t.aBuffer()).split('\n').at(-2);
    assert.equal(renglon.slice(-32).length, 32);
    assert.ok(renglon.endsWith('$32.00'));
  });

  test('pulso del cajón en el pin 2 o 5', () => {
    assert.ok(pulsoCajon(2).includes(PULSO_PIN2));
    assert.ok(pulsoCajon(5).includes(PULSO_PIN5));
  });

  test('ticket de venta: folio, partidas, total y, solo si se pide, el cajón', () => {
    const c = {
      nombre_tienda: 'Mini Súper Don Pepe', ticket_ancho: '58', moneda: 'MXN', formato_fecha: 'dd/mm/aaaa',
      ticket_mostrar_cajero: true, mensaje_ticket: '¡Gracias!', impresora_cortar: true, cajon_pin: 2,
    };
    const venta = {
      folio: 'V-000042', fecha: '2026-12-01T18:30:00Z', cajero: 'Ana', estado: 'completada', metodo_pago: 'efectivo',
      descuento: '0.00', total: '81.00', monto_recibido: '100.00', cambio: '19.00',
      partidas: [{ nombre: 'Jitomate', unidad: 'kg', cantidad: '0.750', precio_unitario: '28.00', importe: '21.00' }],
    };
    const sinCajon = ticketDeVenta(c, venta);
    const texto = textoDe(sinCajon);
    for (const esperado of ['V-000042', '01/12/2026 12:30', 'Atendi\xa2: Ana', '0.75 kg x $28.00', '$81.00', '$19.00']) {
      assert.ok(texto.includes(esperado), `falta "${esperado}"`);
    }
    assert.ok(sinCajon.includes(CORTE));
    assert.ok(!sinCajon.includes(PULSO_PIN2));
    assert.ok(ticketDeVenta(c, venta, { abrirCajon: true }).includes(PULSO_PIN2));
    assert.ok(!ticketDeVenta({ ...c, impresora_cortar: false }, venta).includes(CORTE));
  });
});

describe('impresora de red y cajón', () => {
  let destino;

  before(async () => {
    destino = `127.0.0.1:${impresora.address().port}`;
    await admin.post('/api/caja/abrir', { fondo_inicial: '500' });
    await cajero.post('/api/caja/abrir', { fondo_inicial: '500' });
  });

  async function vender(cliente, metodo = 'efectivo') {
    const arroz = await producto(entorno.db, '7501000000011');
    const [trabajador] = (await entorno.db.query('SELECT id FROM trabajadores WHERE activo ORDER BY id LIMIT 1')).rows;
    const r = await cliente.post('/api/ventas', {
      metodo_pago: metodo,
      monto_recibido: metodo === 'efectivo' ? '100' : undefined,
      trabajador_id: metodo === 'credito' ? trabajador.id : undefined,
      partidas: [{ producto_id: arroz.id, cantidad: '1' }],
    });
    assert.equal(r.status, 201, JSON.stringify(r.datos));
    return r.datos;
  }

  test('sin impresora configurada se avisa que el ticket va por el navegador', async () => {
    const v = await vender(cajero);
    const r = await cajero.post(`/api/equipo/ventas/${v.id}/imprimir`, { abrirCajon: true });
    assert.equal(r.status, 409);
    assert.match(r.datos.error, /navegador/);
  });

  test('configurar: valida la conexión y la dirección; solo el administrador', async () => {
    const conf = (await admin.get('/api/configuracion')).datos;
    const guardar = (cliente, cambios) => cliente.put('/api/configuracion', { ...conf, rfc: conf.rfc ?? '', ...cambios });
    assert.equal((await guardar(admin, { impresora_conexion: 'bluetooth' })).status, 400);
    assert.equal((await guardar(admin, { impresora_conexion: 'red', impresora_destino: '' })).status, 400);
    assert.equal((await guardar(admin, { impresora_conexion: 'red', impresora_destino: 'no es ip!' })).status, 400);
    assert.equal((await guardar(admin, { cajon_pin: 3 })).status, 400);
    assert.equal((await guardar(cajero, { impresora_conexion: 'red', impresora_destino: destino })).status, 403);
    const r = await guardar(admin, { impresora_conexion: 'red', impresora_destino: destino, cajon_abrir_efectivo: true });
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    assert.equal(r.datos.impresora_destino, destino);
    // Otra pantalla que no manda los campos de la impresora no los borra.
    const { impresora_conexion: _c, impresora_destino: _d, cajon_abrir_efectivo: _a, ...sinImpresora } = conf;
    assert.equal((await admin.put('/api/configuracion', { ...sinImpresora, rfc: conf.rfc ?? '' })).status, 200);
    assert.equal((await admin.get('/api/configuracion')).datos.impresora_destino, destino);
  });

  test('al cobrar en efectivo se imprime el ticket y se abre el cajón', async () => {
    recibido = [];
    const v = await vender(cajero);
    const r = await cajero.post(`/api/equipo/ventas/${v.id}/imprimir`, { abrirCajon: true });
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    assert.equal(r.datos.cajon_abierto, true);
    const [trabajo] = await trabajos(1);
    assert.ok(textoDe(trabajo).includes(v.folio));
    assert.ok(trabajo.includes(PULSO_PIN2));
  });

  test('reimprimir, vender a crédito o imprimir una venta de otra caja no abre el cajón', async () => {
    recibido = [];
    const efectivo = await vender(cajero);
    const credito = await vender(cajero, 'credito');
    const delAdmin = await vender(admin);
    await cajero.post(`/api/equipo/ventas/${efectivo.id}/imprimir`, { abrirCajon: false });
    await cajero.post(`/api/equipo/ventas/${credito.id}/imprimir`, { abrirCajon: true });
    // El administrador puede ver la venta del cajero, pero no es de su caja.
    const otra = await admin.post(`/api/equipo/ventas/${efectivo.id}/imprimir`, { abrirCajon: true });
    assert.equal(otra.datos.cajon_abierto, false);
    for (const t of await trabajos(3)) assert.ok(!t.includes(PULSO_PIN2));
    // El cajero no puede imprimir ventas de otros.
    assert.equal((await cajero.post(`/api/equipo/ventas/${delAdmin.id}/imprimir`, {})).status, 404);
  });

  test('botón "Abrir cajón": solo con la caja propia abierta', async () => {
    recibido = [];
    assert.equal((await cajero.post('/api/equipo/cajon', {})).status, 200);
    const [pulso] = await trabajos(1);
    assert.ok(pulso.includes(PULSO_PIN2));

    // El administrador cierra su caja: ya no puede abrir el cajón.
    const { sesion } = (await admin.get('/api/caja/actual')).datos;
    assert.equal((await admin.post(`/api/caja/${sesion.id}/cerrar`, { monto_contado: '0' })).status, 200);
    const sinCaja = await admin.post('/api/equipo/cajon', {});
    assert.equal(sinCaja.status, 409);
    assert.match(sinCaja.datos.error, /caja/);
  });

  test('impresora apagada: error claro y la venta ya quedó guardada', async () => {
    const conf = (await admin.get('/api/configuracion')).datos;
    await admin.put('/api/configuracion', { ...conf, rfc: conf.rfc ?? '', impresora_destino: '127.0.0.1:1' });
    const v = await vender(cajero);
    const r = await cajero.post(`/api/equipo/ventas/${v.id}/imprimir`, { abrirCajon: true });
    assert.equal(r.status, 502);
    assert.match(r.datos.error, /no respondió/);
    assert.equal((await cajero.get(`/api/ventas/${v.id}`)).status, 200);
    await admin.put('/api/configuracion', { ...conf, rfc: conf.rfc ?? '' });
  });

  test('prueba de impresora: solo el administrador, sin guardar', async () => {
    recibido = [];
    assert.equal((await cajero.post('/api/equipo/prueba', { conexion: 'red', destino })).status, 403);
    const r = await admin.post('/api/equipo/prueba', { conexion: 'red', destino, ticket_ancho: '58', abrirCajon: true, cajon_pin: 5 });
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    const [t] = await trabajos(1);
    assert.ok(textoDe(t).includes('Prueba de impresora'));
    assert.ok(t.includes(PULSO_PIN5));
    assert.equal((await admin.post('/api/equipo/prueba', { conexion: 'navegador' })).status, 400);
  });
});
