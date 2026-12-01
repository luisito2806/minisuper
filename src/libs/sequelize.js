import path from 'node:path';
import { Sequelize } from 'sequelize';
import dotenv from 'dotenv';
import setupModels from '../models/index.js';
import { asegurarRestricciones, migrar } from './restricciones.js';
import { aplicarMigraciones, verificarEsquema } from './migraciones.js';
import { MIGRACIONES } from '../migraciones/index.js';
import { sembrar } from './semilla.js';
import { asegurarDisparadores } from './disparadores.js';

// Instalado con MiniSuper-Setup.exe, el .env está en la carpeta de datos
// (MINISUPER_DATOS). Debe cargarse aquí, al importar: el primer .env que se
// carga gana, y este archivo se importa antes que el resto de server.js.
dotenv.config({
    path: process.env.MINISUPER_DATOS ? path.join(process.env.MINISUPER_DATOS, '.env') : '.env',
    quiet: true,
});

let sequelize = null;

/**
 * Crea la conexión (como en biblioteca: DB_NAME, DB_USER, DB_PASSWORD,
 * DB_HOST, DB_PORT) y registra los modelos. `opciones` permite a las
 * pruebas y al demo usar otra base; con `opciones.url` se conecta a esa
 * dirección (postgres://…) en lugar de usar las variables DB_*.
 */
export function conectar(opciones = {}) {
    const { url, ...resto } = opciones;
    const config = {
        dialect: 'postgres',
        logging: false,
        // Fechas y filtros por día en hora de México.
        timezone: 'America/Mexico_City',
        ...resto
    };
    sequelize = url
        ? new Sequelize(url, config)
        : new Sequelize(
            process.env.DB_NAME,
            process.env.DB_USER,
            process.env.DB_PASSWORD,
            { host: process.env.DB_HOST, port: process.env.DB_PORT, ...config }
        );
    setupModels(sequelize);
    return sequelize;
}

export function obtenerSequelize() {
    return sequelize ?? conectar();
}

/** Consulta SQL directa (reportes): parámetros $1, $2… en `bind`. */
export function consultar(sql, bind = [], transaction) {
    const db = obtenerSequelize();
    return db.query(sql, { bind, transaction, type: db.QueryTypes.SELECT });
}

/** Acceso a los modelos: models.Productos, models.Ventas, … */
export const models = new Proxy({}, {
    get: (_, nombre) => obtenerSequelize().models[nombre]
});

/**
 * Prepara la base al arrancar:
 *   1. Aplica las migraciones pendientes (src/migraciones/), una sola vez
 *      cada una. Antes de cambiar una base que ya tiene datos se llama a
 *      `antesDeActualizar` (server.js hace ahí un respaldo); si falla, no se
 *      toca nada.
 *   2. Revisa que la base tenga todas las columnas de los modelos.
 *   3. Restricciones CHECK, disparadores y, si la base está vacía, los
 *      datos iniciales. Todo esto es seguro de repetir en cada arranque.
 */
export async function prepararBaseDeDatos({ datosDePrueba = false, antesDeActualizar } = {}) {
    const db = obtenerSequelize();
    await aplicarMigraciones(db, MIGRACIONES, { antesDeAplicar: antesDeActualizar });
    await verificarEsquema(db);
    await migrar(db);
    await asegurarRestricciones(db);
    await asegurarDisparadores(db);
    await sembrar(db, { datosDePrueba });
}

export default obtenerSequelize;
