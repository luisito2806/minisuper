/**
 * Impresora de tickets (ESC/POS) y cajón de dinero.
 *
 * El ticket impreso dice lo mismo que el del navegador (public/js/ticket-html.js).
 * El cajón solo se abre:
 *   - al imprimir una venta en efectivo recién cobrada en la caja abierta de
 *     quien la cobró (si "Abrir el cajón al cobrar en efectivo" está activo), o
 *   - con el botón "Abrir cajón", para quien tiene su caja abierta.
 * Reimprimir un ticket viejo nunca abre el cajón.
 */
import { models } from '../libs/sequelize.js';
import { ErrorApp } from '../libs/errores.js';
import { TicketEscPos, columnasPorAncho, pulsoCajon } from '../libs/escpos.js';
import { enviarAImpresora, listarImpresoras, separarDireccion } from '../libs/impresora.js';
import { CONEXIONES_IMPRESORA } from '../models/configuracion.model.js';
import configuracionService from './configuracion.service.js';
import ventasService from './ventas.service.js';

const configuracion = new configuracionService();
const ventas = new ventasService();

const METODOS = { efectivo: 'Efectivo', credito: 'Crédito (nómina)', tarjeta: 'Tarjeta', transferencia: 'Transferencia', otro: 'Otro' };
const ABREV = { pieza: 'pz', kg: 'kg', litro: 'L' };

function formatos(c) {
    let dinero;
    try {
        dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: c.moneda });
    } catch {
        dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
    }
    const partes = new Intl.DateTimeFormat('es-MX', {
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        hour12: false, timeZone: 'America/Mexico_City',
    });
    return {
        moneda: (v) => dinero.format(Number(v)),
        fecha: (v) => {
            const p = Object.fromEntries(partes.formatToParts(new Date(v)).map((x) => [x.type, x.value]));
            const f = c.formato_fecha === 'aaaa-mm-dd' ? `${p.year}-${p.month}-${p.day}` : `${p.day}/${p.month}/${p.year}`;
            return `${f} ${p.hour}:${p.minute}`;
        },
        cantidad: (valor, unidad) => {
            const n = Number(valor);
            const texto = unidad === 'pieza'
                ? n.toLocaleString('es-MX', { maximumFractionDigits: 0 })
                : n.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
            return `${texto} ${ABREV[unidad] ?? unidad ?? ''}`.trim();
        },
    };
}

/** Encabezado con los datos de la tienda (igual que el ticket del navegador). */
function encabezado(t, c) {
    t.centrar().negritas().grande().texto(c.nombre_tienda, { columnas: Math.floor(t.columnas / 2) }).grande(false).negritas(false);
    for (const linea of String(c.ticket_encabezado ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) t.texto(linea);
    if (c.direccion) t.texto(c.direccion);
    if (c.telefono) t.texto(`Tel. ${c.telefono}`);
    if (c.rfc) t.texto(`RFC ${c.rfc}`);
    t.izquierda().separador();
}

function terminar(t, c, { abrirCajon = false } = {}) {
    t.avanzar(3);
    if (c.impresora_cortar) t.cortar();
    if (abrirCajon) t.abrirCajon(c.cajon_pin);
    return t.aBuffer();
}

/** Bytes ESC/POS del ticket de una venta (v: como la devuelve ventas.findOne). */
export function ticketDeVenta(c, v, { abrirCajon = false } = {}) {
    const f = formatos(c);
    const t = new TicketEscPos({ columnas: columnasPorAncho(c.ticket_ancho) });
    encabezado(t, c);
    t.texto(`Folio: ${v.folio}`);
    t.texto(`Fecha: ${f.fecha(v.fecha)}`);
    if (c.ticket_mostrar_cajero !== false && v.cajero) t.texto(`Atendió: ${v.cajero}`);
    if (v.estado === 'cancelada') t.negritas().texto('VENTA CANCELADA').negritas(false);
    t.separador();
    for (const p of v.partidas ?? []) {
        t.texto(p.nombre ?? '');
        t.par(`  ${f.cantidad(p.cantidad, p.unidad)} x ${f.moneda(p.precio_unitario)}`, f.moneda(p.importe));
    }
    t.separador();
    if (Number(v.descuento) > 0) t.par('Descuento', `-${f.moneda(v.descuento)}`);
    t.negritas().grande().par('TOTAL', f.moneda(v.total), { columnas: Math.floor(t.columnas / 2) }).grande(false).negritas(false);
    t.par(`Pago: ${METODOS[v.metodo_pago] ?? v.metodo_pago}`, v.monto_recibido ? f.moneda(v.monto_recibido) : '');
    if (v.metodo_pago === 'efectivo') t.par('Cambio', f.moneda(v.cambio));
    if (v.trabajador) {
        t.separador();
        t.texto(`Trabajador: ${v.trabajador.nombre}`);
        t.texto(`Núm. de trabajador: ${v.trabajador.numero}`);
        t.texto('Autorizo que se descuente de mi nómina.');
        t.avanzar(2).texto('Firma: ______________________');
    }
    if (c.mensaje_ticket) {
        t.separador().centrar().texto(c.mensaje_ticket).izquierda();
    }
    return terminar(t, c, { abrirCajon });
}

/** Ticket de prueba: confirma conexión, ancho del papel y acentos. */
export function ticketDePrueba(c, { abrirCajon = false } = {}) {
    const t = new TicketEscPos({ columnas: columnasPorAncho(c.ticket_ancho) });
    encabezado(t, c);
    t.centrar().negritas().texto('Prueba de impresora').negritas(false).izquierda();
    t.texto(`Papel de ${c.ticket_ancho} mm: ${t.columnas} letras por renglón`);
    t.texto('1234567890'.repeat(Math.ceil(t.columnas / 10)).slice(0, t.columnas));
    t.texto('Acentos: á é í ó ú ü ñ Ñ ¿? ¡!');
    t.par('Importe de ejemplo', formatos(c).moneda('1234.5'));
    t.texto(abrirCajon ? 'El cajón debe abrirse ahora.' : 'Si se lee bien, la impresora quedó lista.');
    return terminar(t, c, { abrirCajon });
}

async function cajaAbierta(usuario) {
    return models.SesionesCaja.findOne({ where: { usuario_id: usuario.id, estado: 'abierta' } });
}

function exigirImpresora(c) {
    if (c.impresora_conexion === 'navegador') {
        throw new ErrorApp(409, 'No hay impresora de tickets configurada: el ticket se imprime desde el navegador.');
    }
}

class equipoService {
    constructor() {}

    /**
     * Imprime el ticket de una venta en la impresora configurada. Con
     * abrirCajon = true abre el cajón solo si la venta es en efectivo, está
     * completada y pertenece a la caja abierta de quien imprime.
     */
    async imprimirVenta(id, data, usuario) {
        const c = await configuracion.find();
        exigirImpresora(c);
        const venta = await ventas.findOne(id, usuario); // el cajero solo ve sus ventas
        let abrir = false;
        if (data?.abrirCajon === true && c.cajon_abrir_efectivo && venta.metodo_pago === 'efectivo' && venta.estado === 'completada') {
            const caja = await cajaAbierta(usuario);
            abrir = Boolean(caja && String(caja.id) === String(venta.sesion_caja_id));
        }
        await enviarAImpresora(ticketDeVenta(c, venta, { abrirCajon: abrir }), { conexion: c.impresora_conexion, destino: c.impresora_destino });
        return { impreso: true, cajon_abierto: abrir };
    }

    /** Botón "Abrir cajón": solo con la caja propia abierta. */
    async abrirCajon(usuario) {
        const c = await configuracion.find();
        exigirImpresora(c);
        if (!await cajaAbierta(usuario)) throw new ErrorApp(409, 'Abre tu caja para poder abrir el cajón.');
        await enviarAImpresora(pulsoCajon(c.cajon_pin), { conexion: c.impresora_conexion, destino: c.impresora_destino });
        console.log(`[${new Date().toISOString()}] Cajón abierto manualmente por ${usuario.usuario}.`);
        return { cajon_abierto: true };
    }

    /**
     * Ticket de prueba (administrador). Acepta conexión y destino sin
     * guardar, para probar antes de guardar la configuración.
     */
    async prueba(data = {}) {
        const c = await configuracion.find();
        const conexion = data.conexion ?? c.impresora_conexion;
        const destino = data.destino !== undefined ? String(data.destino ?? '').trim() : c.impresora_destino;
        if (!CONEXIONES_IMPRESORA.includes(conexion) || conexion === 'navegador') {
            throw new ErrorApp(400, 'Elige cómo está conectada la impresora (red, Windows o archivo).');
        }
        if (conexion === 'red') separarDireccion(destino);
        const opciones = {
            ...c,
            ticket_ancho: ['58', '80'].includes(data.ticket_ancho) ? data.ticket_ancho : c.ticket_ancho,
            impresora_cortar: typeof data.cortar === 'boolean' ? data.cortar : c.impresora_cortar,
            cajon_pin: [2, 5].includes(Number(data.cajon_pin)) ? Number(data.cajon_pin) : c.cajon_pin,
        };
        await enviarAImpresora(ticketDePrueba(opciones, { abrirCajon: data.abrirCajon === true }), { conexion, destino });
        return { impreso: true };
    }

    async impresoras() {
        return listarImpresoras();
    }
}

export default equipoService;
