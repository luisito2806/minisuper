import { Model, DataTypes } from 'sequelize';

/**
 * Sesiones de inicio de sesión (la cookie minisuper.sid). Se guardan en la
 * base para que reiniciar el servidor o la computadora no saque a nadie.
 * Las vencidas se borran solas (ver libs/almacen-sesiones.js).
 *
 * No confundir con sesiones_caja (apertura y cierre de caja).
 */
export class SesionesWeb extends Model {
    static config(sequelize) {
        return {
            sequelize,
            tableName: 'sesiones_web',
            modelName: 'SesionesWeb',
            timestamps: false,
            indexes: [
                { name: 'sesiones_web_expira', fields: ['expira'] },
            ],
        };
    }
}

export const SesionesWebSchema = {
    // Identificador aleatorio que lleva la cookie (firmado con SESSION_SECRET).
    sid: {
        allowNull: false,
        primaryKey: true,
        type: DataTypes.STRING(255),
        field: 'sid'
    },
    // Lo que guarda express-session: usuario, fecha de la cookie, etc.
    datos: {
        allowNull: false,
        type: DataTypes.JSONB,
        field: 'datos'
    },
    expira: {
        allowNull: false,
        type: DataTypes.DATE,
        field: 'expira'
    }
};
