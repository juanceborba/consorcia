// src/routes/ingesta.routes.js — Mesa de Ingesta (S5-A, EPIC-02)
// Spec: EPIC-02 §2/§3.5/§5 · PRD-05-08 §8 (política de extracción parcial).
// Contrato:
//   POST /api/edificios/:id/ingesta/documentos → upload + procesamiento → 201
//   GET  /api/ingesta/:id                      → la importación con su sobre
//
// Exporta DOS routers: `ingestaDeEdificioRouter` (montado en edificios.routes.js
// bajo `/:id/ingesta`, con `mergeParams`) y el default sobre `/api/ingesta`.
//
// DECISIONES de S5-A:
//
// 1. El procesamiento es SINCRÓNICO: la capa 1 resuelve en <30ms medido
//    (PRD-05-08 §6.1), así que el upload devuelve el sobre completo en el
//    mismo request — no hay cola ni polling para PDFs de texto. La cola
//    async queda solo para la capa 2 (PRD-05-08 §3.3).
//
// 2. El gate de duplicados corre ANTES de procesar (EPIC-02 §4): SHA-256 del
//    archivo contra las importaciones del edificio. Un duplicado responde 200
//    con `duplicado: true` y la importación previa — la decisión ("ver la
//    anterior o cargarla igual") es del humano; `?forzar=true` la registra.
//
// 3. El sobre normalizado (EPIC-02 §10.1) se persiste ENTERO en `crudo`: es
//    la evidencia reproducible (Ley 941) y lo que la mesa necesita para
//    renderizar sin reprocesar. `camposDetectados` va aparte, solo los
//    campos candidatos, para consulta.
//
// 4. El archivo original se guarda en el upload (no en el confirm): el
//    borrador ya es evidencia, y el "cargarla igual" del gate de duplicados
//    necesita el archivo accesible.
//
// 5. Formato por magic bytes, nunca por extensión ni MIME del cliente
//    (PRD-05-08 §5.1). El límite de tamaño es de multer (15 MB): un PDF de
//    factura pesa ~50 KB; 15 MB cubre escaneados grandes cuando llegue la
//    capa 2.
//
// 6. La confirmación es IDEMPOTENTE por estado: una importación `confirmada`
//    responde 409 IMPORTACION_YA_CONFIRMADA — el doble click o el retry de
//    red no duplica el gasto (EPIC-02 §3.5).
//
// 7. El confirm re-valida TODO en el servidor (§3.5): schema zod + proveedor
//    usable + rubro usable hoja, y en UNA transacción crea el Proveedor (si
//    era nuevo), el Gasto, el Documento vinculado, sella la Importación y
//    deja el AuditLog. Todo o nada: un gasto sin su documento o sin su
//    auditoría no debe existir.

import { Router } from 'express';
import multer from 'multer';
import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import prisma from '../db/prisma.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { tenant, validarEdificio } from '../middleware/tenant.middleware.js';
import { autorizar } from '../middleware/rbac.middleware.js';
import { validarBody } from '../middleware/validation.middleware.js';
import { procesarDocumento } from '../services/docproc/index.js';
import { EMISORES } from '../services/docproc/emisores.js';
import { guardar, segmentoSeguro } from '../services/almacenamiento.js';
import { accionProveedor, porHistorialDelProveedor } from '../services/ingesta/resolvers.js';
import { destinoDe } from '../services/ingesta/registry/destinos.js';
import { aprenderEnConfirmacion, cargarKb } from '../services/ingesta/kb.js';
import { ESTADOS_CONGELANTES } from './gastos.routes.js';
import { rubroUsable } from '../services/rubros.js';
import { confirmarImportacionSchema } from '../schemas/ingesta.schema.js';

const LIMITE_BYTES = 15 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LIMITE_BYTES },
});

const validacionFallida = (message) => ({ error: { code: 'VALIDACION_FALLIDA', message } });
const noEncontrada = () => ({
  error: { code: 'IMPORTACION_NO_ENCONTRADA', message: 'La importación no existe' },
});

// Recurso Cerbos con scope doble org + edificio (contrato en importacion.yaml).
const recursoDeEdificio = (req) => ({
  id: req.edificio.id,
  attr: {
    id: req.edificio.id,
    organizacion_id: req.edificio.organizacionId,
    edificio_id: req.edificio.id,
  },
});

const recursoImportacion = (req) => ({
  id: req.importacion.id,
  attr: {
    id: req.importacion.id,
    organizacion_id: req.importacion.organizacionId,
    edificio_id: req.importacion.edificioId,
  },
});

// ---------------------------------------------------------------------------
// Router de edificio: /api/edificios/:id/ingesta
// ---------------------------------------------------------------------------

export const ingestaDeEdificioRouter = Router({ mergeParams: true });

// POST /documentos — upload + procesamiento síncrono (decisión 1)
ingestaDeEdificioRouter.post(
  '/documentos',
  requireAuth,
  tenant,
  validarEdificio,
  autorizar('importacion', 'create', recursoDeEdificio),
  upload.single('archivo'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json(validacionFallida('Falta el archivo (campo "archivo")'));
      }
      const { buffer, originalname, size } = req.file;

      // Decisión 2: gate de duplicados antes de procesar.
      const hashArchivo = createHash('sha256').update(buffer).digest('hex');
      const previa = await prisma.importacion.findFirst({
        where: {
          organizacionId: req.organizacionId,
          edificioId: req.edificio.id,
          hashArchivo,
          estado: { not: 'descartada' },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, nombreArchivo: true, estado: true, createdAt: true, subidoPor: true },
      });
      if (previa && req.query.forzar !== 'true') {
        return res.json({
          duplicado: true,
          previa,
          mensaje: 'Este archivo ya se cargó en este edificio. ¿Ver la carga anterior o cargarlo igual?',
        });
      }

      // Decisión 1: procesamiento síncrono con el servicio agnóstico (§10.1).
      // La KB aprendida de la org (§10.3) viaja como datos: docproc no
      // conoce la DB — reconoce emisores por CUIT o fingerprint y
      // preconfigura campos con las anclas aprendidas.
      const kb = await cargarKb(req.organizacionId);
      const sobre = await procesarDocumento(buffer, { nombre: originalname, kb });

      // Decisión 4: el original se guarda ya.
      const meta = await guardar(
        `ingesta/${req.organizacionId}/${req.edificio.id}/${hashArchivo.slice(0, 16)}-${segmentoSeguro(originalname)}`,
        buffer
      );

      const importacion = await prisma.importacion.create({
        data: {
          organizacionId: req.organizacionId,
          edificioId: req.edificio.id,
          hashArchivo,
          nombreArchivo: originalname,
          formatoDetectado: sobre.documento.formato,
          tamanoBytes: size,
          storageDriver: meta.storageDriver,
          storageKey: meta.storageKey,
          motor: sobre.documento.motor,
          capa: sobre.documento.capa,
          rutaExtraccion: sobre.documento.rutaExtraccion,
          estadoExtraccion: sobre.status,
          motivoRevision: sobre.reviewReason,
          emisorDetectado: sobre.tipologia.emisor?.id ?? null,
          destinoDetectado:
            EMISORES[sobre.tipologia.emisor?.id]?.destino ??
            sobre.tipologia.destinoSugerido ??
            null,
          esTipologiaNueva: sobre.tipologia.esNueva,
          layoutFingerprint: sobre.tipologia.fingerprint ?? null,
          camposDetectados: sobre.campos,
          // Decisión 3: el sobre entero es la evidencia.
          crudo: sobre,
          subidoPor: req.user.id,
        },
      });

      return res.status(201).json({ importacionId: importacion.id, sobre });
    } catch (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res
          .status(422)
          .json(validacionFallida('El archivo supera el límite de 15 MB'));
      }
      return next(err);
    }
  }
);

// ---------------------------------------------------------------------------
// Router de importación: /api/ingesta/:id
// ---------------------------------------------------------------------------

const router = Router();

// Resuelve `:id` con el aislamiento de la organización y del gestor (mismo
// criterio que validarGasto: otra org → 404, edificio no asignado → 403).
async function validarImportacion(req, res, next) {
  try {
    const importacion = await prisma.importacion.findFirst({
      where: { id: req.params.id },
    });
    if (!importacion || importacion.organizacionId !== req.organizacionId) {
      return res.status(404).json(noEncontrada());
    }
    const esGestor = req.user.roles.includes('gestor');
    if (esGestor && !req.user.edificiosAsignados.includes(importacion.edificioId)) {
      return res.status(403).json({
        error: { code: 'EDIFICIO_NO_ASIGNADO', message: 'El edificio no está asignado a este gestor' },
      });
    }
    req.importacion = importacion;
    return next();
  } catch (err) {
    return next(err);
  }
}

// GET /:id — la importación con su sobre (decisión 3: `crudo` ES el sobre)
router.get(
  '/:id',
  requireAuth,
  tenant,
  validarImportacion,
  autorizar('importacion', 'read', recursoImportacion),
  async (req, res, next) => {
    try {
      const { crudo, ...resto } = req.importacion;
      return res.json({ ...resto, sobre: crudo });
    } catch (err) {
      return next(err);
    }
  }
);

// GET /:id/sugerencias — los resolvers de §3.2 corriendo contra la DB real.
// Es lo que la mesa muestra en Depurar: la acción del proveedor (ya existe /
// crear con los datos del documento) y el rubro por historial del edificio.
router.get(
  '/:id/sugerencias',
  requireAuth,
  tenant,
  validarImportacion,
  autorizar('importacion', 'read', recursoImportacion),
  async (req, res, next) => {
    try {
      const sobre = req.importacion.crudo;
      const proveedor = await accionProveedor(req.organizacionId, sobre);
      const rubro =
        proveedor.accion === 'ninguna'
          ? await porHistorialDelProveedor(
              req.organizacionId,
              req.importacion.edificioId,
              proveedor.proveedor.id
            )
          : null;
      const destinoId =
        req.importacion.destinoDetectado ??
        EMISORES[sobre.tipologia.emisor?.id]?.destino ??
        sobre.tipologia.destinoSugerido ??
        null;
      return res.json({
        destino: destinoDe(destinoId),
        proveedor,
        rubro,
      });
    } catch (err) {
      return next(err);
    }
  }
);

const proveedorInvalido = () => ({
  error: {
    code: 'PROVEEDOR_INVALIDO',
    message: 'El proveedor no existe, está inactivo o no es visible para tu organización',
  },
});

const rubroInvalido = () => ({
  error: {
    code: 'RUBRO_INVALIDO',
    message:
      'El rubro no existe, está inactivo, no es visible para tu organización o no es una hoja del árbol',
  },
});

const MIME_POR_FORMATO = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

// POST /:id/confirmar — la inserción sellada (decisiones 6 y 7, EPIC-02 §2.6).
// Solo org_admin confirma: el gestor cae en el 403 de Cerbos (§5: subir ≠
// confirmar).
router.post(
  '/:id/confirmar',
  requireAuth,
  tenant,
  validarImportacion,
  autorizar('importacion', 'confirm', recursoImportacion),
  validarBody(confirmarImportacionSchema),
  async (req, res, next) => {
    try {
      const imp = req.importacion;

      // Decisión 6: idempotencia por estado.
      if (imp.estado === 'confirmada') {
        return res.status(409).json({
          error: {
            code: 'IMPORTACION_YA_CONFIRMADA',
            message: 'Esta importación ya fue confirmada: el gasto ya existe',
          },
        });
      }
      if (imp.estado === 'descartada') {
        return res.status(409).json({
          error: {
            code: 'IMPORTACION_DESCARTADA',
            message: 'Esta importación fue descartada',
          },
        });
      }

      const { campos, proveedorNuevo, concepto, camposEditados } = req.body;

      // Validaciones cruzadas (decisión 7): proveedor y rubro contra la DB.
      let proveedor = null;
      if (campos.proveedorId) {
        proveedor = await prisma.proveedor.findFirst({
          where: {
            id: campos.proveedorId,
            activo: true,
            OR: [{ organizacionId: req.organizacionId }, { organizacionId: null }],
          },
        });
        if (!proveedor) return res.status(422).json(proveedorInvalido());
      }
      if (!(await rubroUsable(req.organizacionId, campos.rubroId, { soloHojas: true }))) {
        return res.status(422).json(rubroInvalido());
      }

      const sobre = imp.crudo;
      const resultado = await prisma.$transaction(async (tx) => {
        // Proveedor nuevo en línea (§3.6). Si el CUIT ya existe para la org
        // (lo crearon entre la sugerencia y el confirm), se reutiliza: un
        // duplicado rompe el historial de los resolvers.
        if (!proveedor && proveedorNuevo) {
          proveedor = proveedorNuevo.cuit
            ? await tx.proveedor.findFirst({
                where: { cuit: proveedorNuevo.cuit, organizacionId: req.organizacionId },
              })
            : null;
          if (!proveedor) {
            proveedor = await tx.proveedor.create({
              data: {
                organizacionId: req.organizacionId,
                razonSocial: proveedorNuevo.razonSocial,
                cuit: proveedorNuevo.cuit ?? null,
                condicionIva: proveedorNuevo.condicionIva ?? null,
                email: proveedorNuevo.email ?? null,
                telefono: proveedorNuevo.telefono ?? null,
                direccion: proveedorNuevo.direccion ?? null,
                createdBy: req.user.id,
              },
            });
          }
        }

        const gasto = await tx.gasto.create({
          data: {
            organizacionId: req.organizacionId,
            edificioId: imp.edificioId,
            proveedorId: proveedor.id,
            rubroId: campos.rubroId,
            concepto:
              concepto ??
              `${sobre.tipologia.emisor?.nombre ?? 'Comprobante'} — ${imp.nombreArchivo}`,
            descripcion: campos.descripcion ?? null,
            monto: new Decimal(campos.monto).toFixed(2),
            categoria: campos.categoria,
            servicioEspecifico: campos.servicioEspecifico ?? null,
            sectorEspecifico: campos.sectorEspecifico ?? null,
            esOrdinario: campos.esOrdinario,
            fechaGasto: new Date(`${campos.fechaGasto}T00:00:00.000Z`),
            periodo: campos.periodo,
            createdBy: req.user.id,
          },
        });

        // El Documento vinculado (§2.6 paso 2): el original ya estaba en
        // storage desde el upload (decisión 4) y queda BINDEADO al gasto —
        // el comprobante es la referencia permanente del gasto (Ley 941).
        const documento = await tx.documento.create({
          data: {
            organizacionId: req.organizacionId,
            edificioId: imp.edificioId,
            gastoId: gasto.id,
            tipo: 'FACTURA',
            nombre: imp.nombreArchivo,
            url: imp.storageKey ?? '',
            mimeType: MIME_POR_FORMATO[imp.formatoDetectado] ?? 'application/octet-stream',
            tamaño: imp.tamanoBytes,
            textoExtraido: sobre.crudo?.markdown ?? sobre.crudo?.text ?? null,
            uploadedBy: req.user.id,
          },
        });

        const entidadesCreadas = [
          { entidad: 'Gasto', id: gasto.id },
          { entidad: 'Documento', id: documento.id },
          ...(proveedorNuevo ? [{ entidad: 'Proveedor', id: proveedor.id }] : []),
        ];

        const importacion = await tx.importacion.update({
          where: { id: imp.id },
          data: {
            estado: 'confirmada',
            confirmadoPor: req.user.id,
            confirmadoAt: new Date(),
            camposEditados: camposEditados ?? null,
            entidadesCreadas,
          },
        });

        // §10.3: el entrenamiento ES la confirmación. Se aprende estructura
        // (fingerprint del layout + anclas de los campos confirmados), nunca
        // valores, dentro de la misma transacción sellada.
        await aprenderEnConfirmacion(tx, {
          organizacionId: req.organizacionId,
          sobre,
          camposEditados: camposEditados ?? null,
          campos,
          proveedor,
          destino: imp.destinoDetectado,
        });

        await tx.auditLog.create({
          data: {
            organizacionId: req.organizacionId,
            tabla: 'importacion',
            registroId: imp.id,
            accion: 'UPDATE',
            datosAnteriores: { estado: 'borrador' },
            datosNuevos: { estado: 'confirmada', entidadesCreadas },
            diff: camposEditados ?? null,
            usuarioId: req.user.id,
            ipAddress: req.ip ?? null,
            userAgent: req.get('user-agent') ?? null,
          },
        });

        return { gasto, proveedor, documento, importacion, entidadesCreadas };
      });

      return res.status(201).json({
        gasto: { ...resultado.gasto, monto: new Decimal(resultado.gasto.monto).toFixed(2) },
        proveedor: resultado.proveedor,
        documento: resultado.documento,
        importacion: { id: resultado.importacion.id, estado: resultado.importacion.estado },
        entidadesCreadas: resultado.entidadesCreadas,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// POST /:id/deshacer — el deshacer de la mesa (EPIC-02 §2.6: "un DELETE
// inmediato es reversible"). Revierte la confirmación: soft-delete del gasto
// creado y la importación vuelve a 'borrador' — re-confirmar es válido (antes
// quedaba 'confirmada' y el re-confirm moría en un 409). El Documento queda
// vinculado al gasto eliminado (evidencia, Ley 941) y el proveedor creado en
// línea NO se borra: es dato maestro, un deshacer no lo toca. Si el gasto ya
// está congelado en una liquidación, el deshacer es 409 — hay que anular la
// liquidación primero (mismo criterio que editar/eliminar un gasto).
router.post(
  '/:id/deshacer',
  requireAuth,
  tenant,
  validarImportacion,
  autorizar('importacion', 'confirm', recursoImportacion),
  async (req, res, next) => {
    try {
      const imp = req.importacion;
      if (imp.estado !== 'confirmada') {
        return res.status(409).json({
          error: {
            code: 'IMPORTACION_NO_CONFIRMADA',
            message: 'Solo se puede deshacer una importación confirmada',
          },
        });
      }

      const gastoId = (imp.entidadesCreadas ?? []).find((e) => e.entidad === 'Gasto')?.id;
      const gasto = gastoId ? await prisma.gasto.findUnique({ where: { id: gastoId } }) : null;

      if (gasto && !gasto.deletedAt) {
        const congelado = await prisma.liquidacionDetalle.findFirst({
          where: { gastoId: gasto.id, liquidacion: { estado: { in: ESTADOS_CONGELANTES } } },
          select: { liquidacion: { select: { periodo: true, estado: true } } },
        });
        if (congelado) {
          return res.status(409).json({
            error: {
              code: 'GASTO_YA_LIQUIDADO',
              message: `El gasto forma parte de la liquidación ${congelado.liquidacion.periodo} (${congelado.liquidacion.estado}): no se puede deshacer`,
            },
          });
        }
      }

      const importacion = await prisma.$transaction(async (tx) => {
        if (gasto && !gasto.deletedAt) {
          await tx.gasto.update({ where: { id: gasto.id }, data: { deletedAt: new Date() } });
        }
        const actualizada = await tx.importacion.update({
          where: { id: imp.id },
          data: { estado: 'borrador', confirmadoPor: null, confirmadoAt: null },
        });
        await tx.auditLog.create({
          data: {
            organizacionId: req.organizacionId,
            tabla: 'importacion',
            registroId: imp.id,
            accion: 'UPDATE',
            datosAnteriores: { estado: 'confirmada' },
            datosNuevos: { estado: 'borrador', gastoEliminado: gasto?.id ?? null },
            usuarioId: req.user.id,
            ipAddress: req.ip ?? null,
            userAgent: req.get('user-agent') ?? null,
          },
        });
        return actualizada;
      });

      return res.json({
        importacion: { id: importacion.id, estado: importacion.estado },
        gastoId: gasto?.id ?? null,
      });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
