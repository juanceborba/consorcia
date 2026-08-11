// services/ingesta/resolvers.js — Resolución de referencias (EPIC-02 §3.2).
//
// "Detectar el texto 30-54578816-7 es lo fácil. Convertirlo en proveedorId
// es el trabajo." Estos resolvers son la integración ConsorcIA: leen la DB
// del dominio. El procesador de documentos (docproc) no los conoce.
//
//   porCuit                    → clave exacta, confianza alta
//   porHistorialDelProveedor   → las últimas N del edificio: unánime = alta,
//                                dividido = candidatos, sin historial = null.
//                                El historial del edificio es la señal más
//                                fuerte y la más subestimada (§3.2).

import prisma from '../../db/prisma.js';

const N_HISTORIAL = 6;

// Proveedor visible para la org (propio o global) y activo, por CUIT exacto.
export async function porCuit(organizacionId, cuit) {
  if (!cuit) return null;
  return prisma.proveedor.findFirst({
    where: {
      cuit,
      activo: true,
      OR: [{ organizacionId }, { organizacionId: null }],
    },
    select: { id: true, razonSocial: true, cuit: true, rubroHabitualId: true },
  });
}

// El rubro sugerido por el historial del proveedor EN ESTE EDIFICIO.
// Devuelve { rubroId, confianza: 'alta', evidencia } si las últimas N son
// unánimes; { candidatos, confianza: 'media' } si está dividido; null si no
// hay historial (la mesa muestra el select vacío, ámbar).
export async function porHistorialDelProveedor(organizacionId, edificioId, proveedorId) {
  const gastos = await prisma.gasto.findMany({
    where: { organizacionId, edificioId, proveedorId, deletedAt: null },
    orderBy: [{ fechaGasto: 'desc' }, { createdAt: 'desc' }],
    take: N_HISTORIAL,
    select: { rubroId: true, rubro: { select: { id: true, nombre: true } } },
  });
  if (gastos.length === 0) return null;

  const porRubro = new Map();
  for (const g of gastos) {
    const actual = porRubro.get(g.rubroId) ?? { rubro: g.rubro, cantidad: 0 };
    actual.cantidad += 1;
    porRubro.set(g.rubroId, actual);
  }
  const candidatos = [...porRubro.values()].sort((a, b) => b.cantidad - a.cantidad);

  if (candidatos.length === 1) {
    return {
      rubroId: candidatos[0].rubro.id,
      nombre: candidatos[0].rubro.nombre,
      confianza: 'alta',
      evidencia: `últimas ${gastos.length} de este proveedor, unánime`,
    };
  }
  return {
    candidatos: candidatos.map((c) => ({ rubroId: c.rubro.id, nombre: c.rubro.nombre, cantidad: c.cantidad })),
    confianza: 'media',
    evidencia: `historial dividido en las últimas ${gastos.length}`,
  };
}

// La acción de entidad del proveedor (EPIC-02 §3.6): 'ninguna' si el CUIT ya
// existe, 'crear' si no (con los datos que el documento ya extrajo por
// label-valor, para precargar el alta en línea).
export async function accionProveedor(organizacionId, sobre) {
  const cuit =
    sobre.campos.find((c) => c.nombre === 'cuitEmisor')?.valor ??
    sobre.campos.find((c) => c.nombre === 'cuit')?.valor ??
    sobre.tipologia.emisor?.cuit ??
    null;
  const existente = await porCuit(organizacionId, cuit);
  if (existente) return { accion: 'ninguna', cuit, proveedor: existente };
  return {
    accion: 'crear',
    cuit,
    datosDelDocumento: sobre.estructura?.proveedorExtraido ?? null,
    // Emisor de la KB, o la razón social extraída por label-valor genérico
    // (tipología nueva, §10.2).
    razonSocial:
      sobre.tipologia.emisor?.nombre ??
      sobre.campos.find((c) => c.nombre === 'razonSocialEmisor')?.valor ??
      null,
  };
}
