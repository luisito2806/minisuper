/**
 * Motor de migraciones (ver src/migraciones/index.js para agregar una).
 *
 * La tabla `migraciones` guarda el nombre de cada paso ya aplicado. Al
 * arrancar se aplican los pendientes en orden y, al final, se revisa que
 * la base tenga todas las columnas que usan los modelos: si falta alguna,
 * el servidor no arranca y dice cuál, en lugar de fallar a media venta.
 */

/** ¿Existe la tabla en el esquema public? */
export async function existeTabla(db, tabla) {
    const [{ hay }] = await db.query('SELECT to_regclass($1) IS NOT NULL AS hay',
        { bind: [`public.${tabla}`], type: db.QueryTypes.SELECT });
    return hay;
}

async function columnas(db, tabla) {
    try {
        return await db.getQueryInterface().describeTable(tabla);
    } catch {
        return null; // la tabla no existe
    }
}

/** Agrega la columna solo si todavía no existe. */
export async function agregarColumna(db, tabla, columna, definicion) {
    const actuales = await columnas(db, tabla);
    if (!actuales) throw new Error(`La tabla ${tabla} no existe.`);
    if (!actuales[columna]) await db.getQueryInterface().addColumn(tabla, columna, definicion);
}

/**
 * Renombra una columna conservando sus datos. No hace nada si ya está
 * renombrada (base nueva creada con el modelo actual, o paso repetido).
 */
export async function renombrarColumna(db, tabla, anterior, nueva) {
    const actuales = await columnas(db, tabla);
    if (!actuales) throw new Error(`La tabla ${tabla} no existe.`);
    if (actuales[anterior] && !actuales[nueva]) {
        await db.getQueryInterface().renameColumn(tabla, anterior, nueva);
    }
}

export async function crearTablaMigraciones(db) {
    await db.query(`CREATE TABLE IF NOT EXISTS migraciones (
        nombre VARCHAR(100) PRIMARY KEY,
        aplicada_en TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
    )`);
}

export async function migracionesAplicadas(db) {
    const filas = await db.query('SELECT nombre FROM migraciones', { type: db.QueryTypes.SELECT });
    return new Set(filas.map((f) => f.nombre));
}

/**
 * Aplica los pasos pendientes de `lista`, en orden. Si la base ya tiene
 * datos, antes llama a `antesDeAplicar` (server.js hace ahí un respaldo);
 * si esa función falla, no se toca nada. Devuelve los nombres aplicados.
 */
export async function aplicarMigraciones(db, lista, { antesDeAplicar } = {}) {
    const nombres = lista.map((m) => m.nombre);
    if (new Set(nombres).size !== nombres.length) throw new Error('Hay dos migraciones con el mismo nombre.');

    await crearTablaMigraciones(db);
    const aplicadas = await migracionesAplicadas(db);
    const pendientes = lista.filter((m) => !aplicadas.has(m.nombre));
    if (!pendientes.length) return [];

    if (antesDeAplicar && await existeTabla(db, 'ventas')) await antesDeAplicar(pendientes.map((m) => m.nombre));
    for (const m of pendientes) {
        try {
            await m.subir({ db });
        } catch (error) {
            error.message = `La migración ${m.nombre} falló: ${error.message}`;
            throw error;
        }
        await db.query('INSERT INTO migraciones (nombre) VALUES ($1)', { bind: [m.nombre] });
    }
    return pendientes.map((m) => m.nombre);
}

/**
 * Compara los modelos con la base. Devuelve la lista de lo que falta
 * ("tabla" o "tabla.columna"); vacía si todo coincide.
 */
export async function faltantesEnLaBase(db) {
    const faltan = [];
    for (const modelo of Object.values(db.models)) {
        const tabla = modelo.getTableName();
        const actuales = await columnas(db, tabla);
        if (!actuales) {
            faltan.push(tabla);
            continue;
        }
        for (const atributo of Object.values(modelo.getAttributes())) {
            if (!actuales[atributo.field]) faltan.push(`${tabla}.${atributo.field}`);
        }
    }
    return faltan;
}

export async function verificarEsquema(db) {
    const faltan = await faltantesEnLaBase(db);
    if (faltan.length) {
        throw new Error(`A la base le falta: ${faltan.join(', ')}. ` +
            'Si cambiaste un modelo, agrega su migración en src/migraciones/index.js.');
    }
}
