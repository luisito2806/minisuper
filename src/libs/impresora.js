/**
 * Envía bytes ESC/POS a la impresora de tickets, sin librerías:
 *
 *   red      Impresora con red (Ethernet o Wi-Fi): "IP:puerto" (9100 si no
 *            se indica). Se conecta directo por TCP.
 *   windows  Impresora instalada en Windows (USB): su nombre tal como sale
 *            en "Impresoras y escáneres". Se manda en modo RAW con la API
 *            de impresión de Windows (winspool) desde PowerShell.
 *   archivo  Ruta a la que se escriben los bytes: una impresora compartida
 *            (\\localhost\Ticket) o el dispositivo en Linux (/dev/usb/lp0).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import { ErrorApp } from './errores.js';

const ESPERA_MS = 8000;

/** "192.168.1.50" o "192.168.1.50:9100" → { host, puerto } */
export function separarDireccion(destino) {
    const m = /^([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/.exec(String(destino ?? '').trim());
    if (!m) throw new ErrorApp(400, 'La dirección de la impresora debe ser IP o nombre, con puerto opcional (ej. 192.168.1.50:9100).');
    const puerto = m[2] ? Number(m[2]) : 9100;
    if (puerto < 1 || puerto > 65535) throw new ErrorApp(400, 'El puerto de la impresora no es válido.');
    return { host: m[1], puerto };
}

function enviarPorRed(datos, destino, espera) {
    const { host, puerto } = separarDireccion(destino);
    return new Promise((ok, falla) => {
        const socket = net.createConnection({ host, port: puerto });
        let terminado = false;
        const fin = (error) => {
            if (terminado) return;
            terminado = true;
            socket.setTimeout(0);
            if (error) {
                socket.destroy();
                falla(new ErrorApp(502, `La impresora ${host}:${puerto} no respondió: ${error.message}. Revisa que esté prendida, con papel y en la misma red.`));
            } else {
                ok();
                // La impresora cierra la conexión; si no, se cierra aquí.
                setTimeout(() => socket.destroy(), 2000).unref();
            }
        };
        socket.setTimeout(espera, () => fin(new Error('tiempo agotado')));
        socket.on('error', fin);
        // end() manda los datos y avisa que no hay más; el callback llega
        // cuando ya salieron hacia la impresora.
        socket.on('connect', () => socket.end(datos, () => fin()));
    });
}

async function enviarAArchivo(datos, destino) {
    try {
        await fs.writeFile(destino, datos);
    } catch (error) {
        throw new ErrorApp(502, `No se pudo escribir en ${destino}: ${error.code ?? error.message}. Revisa la ruta de la impresora.`);
    }
}

// Programa de PowerShell que manda los bytes (en base64 por la entrada
// estándar) a la impresora cuyo nombre va en MINISUPER_IMPRESORA.
const PS_RAW = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ImpresoraRaw {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool OpenPrinter(string nombre, out IntPtr h, IntPtr d);
    [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern int StartDocPrinter(IntPtr h, int nivel, [In] DOCINFO di);
    [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
    [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
    [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr h, byte[] datos, int n, out int escritos);
    public static void Enviar(string impresora, byte[] datos) {
        IntPtr h;
        if (!OpenPrinter(impresora, out h, IntPtr.Zero)) throw new Exception("No existe la impresora " + impresora);
        try {
            DOCINFO di = new DOCINFO();
            di.pDocName = "Ticket Mini Super";
            di.pDataType = "RAW";
            if (StartDocPrinter(h, 1, di) == 0) throw new Exception("La impresora no acepto el trabajo");
            try {
                StartPagePrinter(h);
                int escritos;
                if (!WritePrinter(h, datos, datos.Length, out escritos) || escritos != datos.Length)
                    throw new Exception("No se pudo enviar todo el ticket");
                EndPagePrinter(h);
            } finally { EndDocPrinter(h); }
        } finally { ClosePrinter(h); }
    }
}
'@
$datos = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
[ImpresoraRaw]::Enviar($env:MINISUPER_IMPRESORA, $datos)
`;

const LISTAR_IMPRESORAS = 'Get-Printer | Select-Object -ExpandProperty Name | ConvertTo-Json -Compress';

/** Ejecuta un programa de PowerShell y devuelve lo que escribió. */
function powershell(programa, { entrada = '', env = {}, espera = ESPERA_MS * 2 } = {}) {
    return new Promise((ok, falla) => {
        const codificado = Buffer.from(programa, 'utf16le').toString('base64');
        const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', codificado],
            { env: { ...process.env, ...env }, windowsHide: true });
        let salida = '';
        let error = '';
        const reloj = setTimeout(() => ps.kill(), espera);
        ps.stdout.on('data', (d) => { salida += d; });
        ps.stderr.on('data', (d) => { error += d; });
        ps.on('error', (e) => { clearTimeout(reloj); falla(e); });
        ps.on('close', (codigo) => {
            clearTimeout(reloj);
            if (codigo === 0) return ok(salida);
            // Primer renglón del error de PowerShell, sin la ruta del script.
            const detalle = error.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('At line')) || `código ${codigo}`;
            falla(new Error(detalle.replace(/^Exception calling .*?: "?/, '').replace(/"$/, '')));
        });
        ps.stdin.end(entrada);
    });
}

function soloWindows() {
    if (process.platform !== 'win32') {
        throw new ErrorApp(400, 'La conexión "Impresora de Windows" solo funciona en Windows. Usa "Red" o "Archivo".');
    }
}

async function enviarAWindows(datos, destino, espera) {
    soloWindows();
    try {
        await powershell(PS_RAW, { entrada: datos.toString('base64'), env: { MINISUPER_IMPRESORA: destino }, espera: espera * 2 });
    } catch (error) {
        throw new ErrorApp(502, `No se pudo imprimir en "${destino}": ${error.message}`);
    }
}

/** Nombres de las impresoras instaladas en Windows (para elegir en Configuración). */
export async function listarImpresoras() {
    soloWindows();
    try {
        const salida = (await powershell(LISTAR_IMPRESORAS)).trim();
        if (!salida) return [];
        const lista = JSON.parse(salida);
        return Array.isArray(lista) ? lista : [lista];
    } catch (error) {
        throw new ErrorApp(502, `No se pudo obtener la lista de impresoras: ${error.message}`);
    }
}

/**
 * Manda `datos` (Buffer) a la impresora configurada.
 * conexion: 'red' | 'windows' | 'archivo'.
 */
export async function enviarAImpresora(datos, { conexion, destino }, { espera = ESPERA_MS } = {}) {
    if (!destino) throw new ErrorApp(409, 'Falta indicar la impresora en Configuración → Impresora de tickets y cajón.');
    switch (conexion) {
        case 'red': return enviarPorRed(datos, destino, espera);
        case 'windows': return enviarAWindows(datos, destino, espera);
        case 'archivo': return enviarAArchivo(datos, destino);
        default:
            throw new ErrorApp(409, 'No hay impresora de tickets configurada: el ticket se imprime desde el navegador.');
    }
}
