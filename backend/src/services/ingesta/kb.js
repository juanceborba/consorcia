// services/ingesta/kb.js — Persistencia de la KB de aprendizaje (EPIC-02
// §10.3). docproc/kb.js es puro (estructura, nunca valores); acá se lee y se
// escribe la tabla `emisores_aprendidos`, POR ORGANIZACIÓN — el compartido
// global de fingerprints es una decisión abierta con revisión de privacidad
// (Ley 25.326).

import prisma from '../../db/prisma.js';
import { construirEntradaKb, mergeAnclas } from '../docproc/kb.js';

// La KB de la org, en la forma que espera docproc (datos planos).
export async function cargarKb(organizacionId) {
  return prisma.emisorAprendido.findMany({
    where: { organizacionId },
    select: {
      huella: true,
      cuit: true,
      nombre: true,
      destino: true,
      fingerprint: true,
      anclas: true,
      confirmaciones: true,
    },
  });
}

// Cada confirmación es un evento de aprendizaje (§10.3). Se llama DENTRO de
// la transacción del confirm: el aprendizaje es parte del sellado — si no se
// puede aprender, no se confirma a medias.
//
// Identidad de la entrada: la huella del layout, o el CUIT si el documento no
// tenía posiciones (fallback plain-text) o el layout cambió entre facturas.
export async function aprenderEnConfirmacion(
  tx,
  { organizacionId, sobre, camposEditados, campos, proveedor, destino },
) {
  const entrada = construirEntradaKb({ sobre, camposEditados, campos, proveedor, destino });
  if (!entrada) return null; // sin fingerprint ni CUIT: nada reconocible después

  const condiciones = [];
  if (entrada.huella) condiciones.push({ huella: entrada.huella });
  if (entrada.cuit) condiciones.push({ cuit: entrada.cuit });
  const existente = await tx.emisorAprendido.findFirst({
    where: { organizacionId, OR: condiciones },
  });

  if (!existente) {
    return tx.emisorAprendido.create({
      data: { organizacionId, ...entrada },
    });
  }
  return tx.emisorAprendido.update({
    where: { id: existente.id },
    data: {
      // La evidencia más reciente es la mejor: layout, identidad y destino se
      // actualizan; las anclas se fusionan campo por campo.
      huella: entrada.huella ?? existente.huella,
      fingerprint: entrada.fingerprint ?? existente.fingerprint,
      cuit: entrada.cuit ?? existente.cuit,
      nombre: entrada.nombre ?? existente.nombre,
      destino: entrada.destino ?? existente.destino,
      anclas: mergeAnclas(existente.anclas, entrada.anclas),
      verificaciones: entrada.verificaciones ?? existente.verificaciones,
      confirmaciones: { increment: 1 },
    },
  });
}
