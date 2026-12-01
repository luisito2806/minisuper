import equipoService from '../services/equipo.service.js';
import { manejarError } from '../libs/errores.js';

const service = new equipoService();

const imprimirVenta = async (req, res) => {
    try {
        const response = await service.imprimirVenta(req.params.id, req.body, req.usuario);
        res.json(response);
    } catch (error) {
        manejarError(res, error);
    }
};

const abrirCajon = async (req, res) => {
    try {
        const response = await service.abrirCajon(req.usuario);
        res.json(response);
    } catch (error) {
        manejarError(res, error);
    }
};

const prueba = async (req, res) => {
    try {
        const response = await service.prueba(req.body);
        res.json(response);
    } catch (error) {
        manejarError(res, error);
    }
};

const impresoras = async (req, res) => {
    try {
        const response = await service.impresoras();
        res.json(response);
    } catch (error) {
        manejarError(res, error);
    }
};

export default { imprimirVenta, abrirCajon, prueba, impresoras };
