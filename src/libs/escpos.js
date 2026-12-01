/**
 * Comandos ESC/POS: el "idioma" de casi todas las impresoras térmicas de
 * tickets (Epson, Star en modo ESC/POS, 3nStar, Ec Line y las genéricas
 * de 58 y 80 mm). Se arma el ticket como bytes, sin librerías.
 *
 * El cajón de dinero se conecta a la impresora (cable RJ11) y se abre con
 * un pulso que también manda la impresora.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/** Letras del español en la página de códigos PC850 (ESC t 2). */
const PC850 = {
    'á': 0xa0, 'é': 0x82, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5,
    'ü': 0x81, 'Ü': 0x9a, 'Á': 0xb5, 'É': 0x90, 'Í': 0xd6, 'Ó': 0xe0, 'Ú': 0xe9,
    '¿': 0xa8, '¡': 0xad, '°': 0xf8, '×': 0x9e, '·': 0xfa, '«': 0xae, '»': 0xaf,
};
const EQUIVALENTES = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '€': 'EUR' };

/** Convierte texto a bytes PC850. Lo que no existe se aproxima o queda como "?". */
export function codificar(texto) {
    const bytes = [];
    for (const c of String(texto ?? '')) {
        const codigo = c.codePointAt(0);
        if (codigo >= 0x20 && codigo < 0x7f) bytes.push(codigo);
        else if (PC850[c] !== undefined) bytes.push(PC850[c]);
        else if (EQUIVALENTES[c]) bytes.push(...Buffer.from(EQUIVALENTES[c], 'ascii'));
        else if (c === '\t') bytes.push(0x20);
        else {
            // Sin acento (ç → c) o "?" si no hay equivalente.
            const base = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
            bytes.push(base.length === 1 && base.charCodeAt(0) < 0x7f ? base.charCodeAt(0) : 0x3f);
        }
    }
    return bytes;
}

/** Corta un texto en renglones de máximo `ancho` caracteres, por palabras. */
export function ajustar(texto, ancho) {
    const renglones = [];
    for (const parrafo of String(texto ?? '').split('\n')) {
        let actual = '';
        for (const palabra of parrafo.split(/\s+/).filter(Boolean)) {
            let resto = palabra;
            while (resto.length > ancho) { // palabra más larga que el renglón
                if (actual) { renglones.push(actual); actual = ''; }
                renglones.push(resto.slice(0, ancho));
                resto = resto.slice(ancho);
            }
            if (!actual) actual = resto;
            else if (actual.length + 1 + resto.length <= ancho) actual += ` ${resto}`;
            else { renglones.push(actual); actual = resto; }
        }
        renglones.push(actual);
    }
    return renglones;
}

/** Caracteres por renglón según el ancho del papel (letra normal). */
export const columnasPorAncho = (ancho) => (String(ancho) === '58' ? 32 : 48);

export class TicketEscPos {
    constructor({ columnas = 48 } = {}) {
        this.columnas = columnas;
        this.bytes = [ESC, 0x40, ESC, 0x74, 0x02]; // iniciar + página de códigos PC850
    }

    comando(...b) {
        this.bytes.push(...b);
        return this;
    }

    centrar() { return this.comando(ESC, 0x61, 1); }
    izquierda() { return this.comando(ESC, 0x61, 0); }
    negritas(activar = true) { return this.comando(ESC, 0x45, activar ? 1 : 0); }
    /** Letra al doble de alto y ancho (títulos y total). */
    grande(activar = true) { return this.comando(GS, 0x21, activar ? 0x11 : 0x00); }

    /** Texto ajustado al ancho (en letra grande caben la mitad de columnas). */
    texto(t, { columnas = this.columnas } = {}) {
        for (const r of ajustar(t, columnas)) this.bytes.push(...codificar(r), LF);
        return this;
    }

    separador() {
        return this.texto('-'.repeat(this.columnas));
    }

    /** Texto a la izquierda e importe a la derecha en el mismo renglón. */
    par(izquierda, derecha, { columnas = this.columnas } = {}) {
        const der = String(derecha ?? '');
        const espacio = columnas - der.length - 1;
        const renglones = ajustar(izquierda, Math.max(espacio, 1));
        const ultimo = renglones.pop();
        for (const r of renglones) this.bytes.push(...codificar(r), LF);
        this.bytes.push(...codificar(ultimo.padEnd(columnas - der.length) + der), LF);
        return this;
    }

    avanzar(renglones = 1) { return this.comando(ESC, 0x64, renglones); }

    /** Avanza el papel y corta (corte parcial; las que no tienen cortador lo ignoran). */
    cortar() { return this.comando(GS, 0x56, 0x42, 0x03); }

    /** Pulso para abrir el cajón conectado al pin 2 (el común) o al 5. */
    abrirCajon(pin = 2) { return this.comando(ESC, 0x70, pin === 5 ? 1 : 0, 25, 250); }

    aBuffer() { return Buffer.from(this.bytes); }
}

/** Solo el pulso del cajón (botón "Abrir cajón"). */
export function pulsoCajon(pin = 2) {
    return Buffer.from([ESC, 0x40, ESC, 0x70, pin === 5 ? 1 : 0, 25, 250]);
}
