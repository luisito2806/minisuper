/**
 * Almacén de sesiones de express-session en PostgreSQL (tabla sesiones_web).
 *
 * Antes las sesiones vivían en la memoria del servidor: al reiniciarlo (o
 * al apagarse la computadora) todos tenían que volver a entrar. Ahora se
 * guardan en la base y sobreviven a los reinicios. Las vencidas se borran
 * al leerlas y, además, cada hora.
 */
import session from 'express-session';
import { Op } from 'sequelize';
import { models } from './sequelize.js';

const DOCE_HORAS = 12 * 60 * 60 * 1000;
const UNA_HORA = 60 * 60 * 1000;

/** Vencimiento de la sesión: el de su cookie o, si no tiene, 12 horas. */
function vencimiento(sesion) {
    const expira = sesion?.cookie?.expires;
    return expira ? new Date(expira) : new Date(Date.now() + DOCE_HORAS);
}

const responder = (promesa, cb, transformar = () => undefined) => {
    promesa.then((valor) => cb?.(null, transformar(valor)), (error) => cb?.(error));
};

export class AlmacenSesiones extends session.Store {
    constructor({ limpiarCada = UNA_HORA } = {}) {
        super();
        if (limpiarCada) {
            this.temporizador = setInterval(() => this.limpiar().catch(() => {}), limpiarCada);
            this.temporizador.unref();
        }
    }

    get(sid, cb) {
        const leer = async () => {
            const fila = await models.SesionesWeb.findByPk(sid);
            if (!fila) return null;
            if (fila.expira <= new Date()) {
                await fila.destroy();
                return null;
            }
            return fila.datos;
        };
        responder(leer(), cb, (datos) => datos);
    }

    set(sid, sesion, cb) {
        // JSON.parse(JSON.stringify()) quita los métodos de la cookie.
        const datos = JSON.parse(JSON.stringify(sesion));
        responder(models.SesionesWeb.upsert({ sid, datos, expira: vencimiento(sesion) }), cb);
    }

    destroy(sid, cb) {
        responder(models.SesionesWeb.destroy({ where: { sid } }), cb);
    }

    /** Alarga el vencimiento; no escribe si cambió menos de un minuto. */
    touch(sid, sesion, cb) {
        const expira = vencimiento(sesion);
        responder(models.SesionesWeb.update({ expira },
            { where: { sid, expira: { [Op.lt]: new Date(expira.getTime() - 60 * 1000) } } }), cb);
    }

    /** Borra las sesiones vencidas. Devuelve cuántas borró. */
    limpiar() {
        return models.SesionesWeb.destroy({ where: { expira: { [Op.lte]: new Date() } } });
    }

    cerrar() {
        clearInterval(this.temporizador);
    }
}
