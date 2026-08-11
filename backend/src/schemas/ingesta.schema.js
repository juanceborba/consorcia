// src/schemas/ingesta.schema.js — Validación del confirm de la Mesa de
// Ingesta (S5-A, EPIC-02 §3.5). El servidor re-valida TODO: lo que manda la
// mesa es la intención del humano, pero la escritura se hace con estos
// esquemas y las validaciones cruzadas de la ruta — nunca con confianza en
// el cliente.
import { z } from 'zod';
import { CONDICIONES_IVA } from '../services/docproc/emisores.js';

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/; // "2026-08"
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTO = /^\d{1,12}(\.\d{1,2})?$/; // "130306.21" — string, nunca float
const CUIT = /^\d{2}-\d{7,8}-\d$/;

// La mesa manda strings vacíos para los opcionales sin valor ("el documento
// no traía email"): se normalizan a undefined en vez de rechazar el confirm.
const opcionalVacio = (schema) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

export const confirmarImportacionSchema = z
  .object({
    concepto: z.string().min(1).max(200).optional(),
    campos: z.object({
      proveedorId: z.string().uuid().optional(),
      monto: z.string().regex(MONTO, 'El monto tiene que ser un decimal válido ("130306.21")'),
      fechaGasto: z.string().regex(FECHA_ISO, 'La fecha tiene que ser ISO ("2026-08-29")'),
      periodo: z.string().regex(PERIODO, 'El período tiene que ser "aaaa-mm"'),
      rubroId: z.string().uuid(),
      categoria: z.enum(['A', 'B', 'C']).default('A'),
      esOrdinario: z.boolean().default(true),
      descripcion: z.string().max(500).optional(),
      servicioEspecifico: z.string().max(100).optional(),
      sectorEspecifico: z.string().max(100).optional(),
    }),
    // §3.6: alta en línea con los datos del documento (label-valor precarga,
    // el humano confirma). Si el CUIT ya existe para la org, se reutiliza —
    // un duplicado de proveedor rompe el historial de los resolvers.
    proveedorNuevo: z
      .object({
        razonSocial: z.string().min(1).max(200),
        cuit: opcionalVacio(z.string().regex(CUIT, 'CUIT inválido ("30-54578816-7")')),
        // Normalizada (código AFIP canónico), nunca el texto crudo del documento.
        condicionIva: opcionalVacio(z.enum(CONDICIONES_IVA)),
        email: opcionalVacio(z.string().email()),
        telefono: z.string().max(50).optional(),
        direccion: z.string().max(200).optional(),
      })
      .optional(),
    // §5: el diff máquina vs humano — la medición continua de la calidad del
    // extractor. Lo arma la mesa en Depurar.
    camposEditados: z.record(z.string(), z.any()).optional(),
  })
  .refine((d) => d.campos.proveedorId || d.proveedorNuevo, {
    message: 'Falta el proveedor: proveedorId existente o proveedorNuevo',
  });
