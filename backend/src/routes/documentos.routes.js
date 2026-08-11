// src/routes/documentos.routes.js — Documentos del dominio (EPIC-02).
//
//   GET /api/documentos/:id/archivo → el archivo original, en streaming
//
// El comprobante bindeado a un gasto por la Mesa de Ingesta es la referencia
// permanente del gasto (Ley 941): desde el form de edición se abre por acá.
// La descarga es siempre una ruta de la API con auth — nunca una URL de
// storage (mismo contrato que `GET /api/recibos/:id/descargar`, S3-05).
// `Documento.url` guarda el storageKey del archivo (S5-A).

import { Router } from 'express';
import prisma from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { tenant } from '../middleware/tenant.middleware.js';
import { autorizar } from '../middleware/rbac.middleware.js';
import { abrirLectura } from '../services/almacenamiento.js';

const router = Router();

const noEncontrado = () => ({
  error: { code: 'DOCUMENTO_NO_ENCONTRADO', message: 'El documento no existe' },
});

// Recurso Cerbos con scope doble org + edificio (contrato en documento.yaml).
const recursoDocumento = (req) => ({
  id: req.documento.id,
  attr: {
    id: req.documento.id,
    organizacion_id: req.documento.organizacionId,
    edificio_id: req.documento.edificioId,
  },
});

// Resuelve `:id` con el aislamiento de la organización y del gestor (mismo
// criterio que validarImportacion: otra org → 404, edificio no asignado → 403).
async function validarDocumento(req, res, next) {
  try {
    const documento = await prisma.documento.findFirst({
      where: { id: req.params.id },
    });
    if (!documento || documento.organizacionId !== req.organizacionId) {
      return res.status(404).json(noEncontrado());
    }
    const esGestor = req.user.roles.includes('gestor');
    if (esGestor && !req.user.edificiosAsignados.includes(documento.edificioId)) {
      return res.status(403).json({
        error: { code: 'EDIFICIO_NO_ASIGNADO', message: 'El edificio no está asignado a este gestor' },
      });
    }
    req.documento = documento;
    return next();
  } catch (err) {
    return next(err);
  }
}

// GET /:id/archivo — el archivo original. `inline` (no `attachment`): el
// comprobante se ABRE en el navegador como referencia del gasto; la
// descarga la hace el browser desde ahí si hace falta.
router.get(
  '/:id/archivo',
  requireAuth,
  tenant,
  validarDocumento,
  autorizar('documento', 'read', recursoDocumento),
  async (req, res, next) => {
    try {
      const stream = await abrirLectura(req.documento.url);
      if (!stream) {
        // El registro existe pero el archivo no está (volumen recreado): 404
        // con un código propio, no un 500 — el estado del sistema es conocido.
        return res.status(404).json({
          error: {
            code: 'ARCHIVO_NO_DISPONIBLE',
            message: 'El archivo del documento no está disponible en el almacenamiento',
          },
        });
      }

      const nombreSeguro = req.documento.nombre.replace(/["\r\n]/g, '');
      res.setHeader('Content-Type', req.documento.mimeType);
      res.setHeader('Content-Length', req.documento.tamaño);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${nombreSeguro}"; filename*=UTF-8''${encodeURIComponent(req.documento.nombre)}`
      );

      stream.on('error', (err) => {
        if (!res.headersSent) return next(err);
        return res.destroy(err);
      });
      return stream.pipe(res);
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
