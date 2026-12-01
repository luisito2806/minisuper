import express from 'express';
import equipoController from '../controllers/equipo.controller.js';
import { soloAdmin } from '../middlewares/auth.middleware.js';

const router = express.Router();

// Impresora de tickets y cajón de dinero.
router
    .get('/impresoras', soloAdmin, equipoController.impresoras)
    .post('/prueba', soloAdmin, equipoController.prueba)
    .post('/cajon', equipoController.abrirCajon)
    .post('/ventas/:id/imprimir', equipoController.imprimirVenta);

export default router;
