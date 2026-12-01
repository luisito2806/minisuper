/**
 * Migraciones: cada cambio a las tablas es un paso con nombre que se aplica
 * UNA sola vez, en orden, y queda anotado en la tabla `migraciones`.
 *
 * Reglas para agregar una:
 *   1. Cambia el modelo en src/models/ (para que el código lo use).
 *   2. Agrega aquí, AL FINAL, un paso con un nombre nuevo que empiece con la
 *      fecha (AAAA-MM-DD-NN-que-hace). Nunca cambies ni borres un paso que
 *      ya se publicó: las tiendas ya lo aplicaron.
 *   3. El paso debe poder repetirse sin daño ("si no existe, créalo"):
 *      en una base nueva el primer paso crea las tablas con los modelos
 *      actuales, así que las columnas nuevas ya pueden estar.
 *   4. Para RENOMBRAR una columna usa renombrarColumna(): conserva los
 *      datos (sync({ alter: true }) borraba la vieja y creaba una vacía).
 *
 * Antes de aplicar pasos pendientes en una base con datos, el servidor hace
 * un respaldo. Si un paso falla, el servidor no arranca y el siguiente
 * arranque lo reintenta.
 */
import { DataTypes } from 'sequelize';
import { quitarLlavesDuplicadas } from '../libs/restricciones.js';
import { agregarColumna, existeTabla } from '../libs/migraciones.js';

export const MIGRACIONES = [
    {
        // Línea base. Base nueva: crea las tablas con los modelos. Base de una
        // versión anterior (antes de las migraciones): la pone al día por
        // última vez con sync({ alter: true }), como hacía el arranque.
        nombre: '2026-12-01-01-esquema-base',
        async subir({ db }) {
            await db.query('CREATE SEQUENCE IF NOT EXISTS folio_ventas_seq');
            await db.query('CREATE SEQUENCE IF NOT EXISTS folio_compras_seq');
            if (await existeTabla(db, 'ventas')) {
                await db.sync({ alter: true });
                await quitarLlavesDuplicadas(db);
            } else {
                await db.sync();
            }
        },
    },
    {
        // Las sesiones de inicio de sesión se guardan en la base.
        nombre: '2026-12-01-02-sesiones-web',
        async subir({ db }) {
            await db.models.SesionesWeb.sync();
        },
    },
    {
        // Impresora de tickets (ESC/POS) y cajón de dinero.
        nombre: '2026-12-01-03-impresora-y-cajon',
        async subir({ db }) {
            await agregarColumna(db, 'configuracion', 'impresora_conexion',
                { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'navegador' });
            await agregarColumna(db, 'configuracion', 'impresora_destino',
                { type: DataTypes.STRING(255), allowNull: true });
            await agregarColumna(db, 'configuracion', 'impresora_cortar',
                { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true });
            await agregarColumna(db, 'configuracion', 'cajon_abrir_efectivo',
                { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
            await agregarColumna(db, 'configuracion', 'cajon_pin',
                { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 2 });
        },
    },
];
