// services/docproc/kb.js — Base de conocimiento de aprendizaje (EPIC-02 §10.3).
//
// "El entrenamiento es la confirmación": cada confirm persiste estructura,
// NUNCA valores — el fingerprint son labels + posiciones cuantizadas y las
// anclas son la coordenada donde vivía cada campo confirmado. Con eso el
// segundo documento de una tipología ya viene reconocido (CUIT ↔ nombre ↔
// fingerprint) y preconfigurado (anclas → campos candidatos).
//
// Módulo PURO: no conoce Prisma ni ConsorcIA. La persistencia vive en
// services/ingesta/kb.js; acá entran y salen datos.

import { createHash } from 'node:crypto';
import { RE_FECHA, RE_MASCARA, RE_VALOR_PURO } from './emisores.js';
import { parseImporte } from './pares.js';

const CUANTIA_PT = 5; // grilla de cuantización del fingerprint
const TOLERANCIA_FP_PT = 8; // juego de layout entre dos docs del mismo emisor
const TOLERANCIA_ANCLA_PT = 12; // búsqueda del valor alrededor de la ancla
const UMBRAL_FINGERPRINT = 0.6; // fracción mínima de labels del layout presentes
const MAX_LABELS_FP = 120;

export function normalizar(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ¿Label estructural? Es el texto FIJO del formulario ("Importe Total:",
// "CUIT", "Fecha de Emisión"): no un valor, no una fecha, no una máscara,
// no un número suelto. Los valores cambian entre facturas; los labels no.
function esLabel(texto) {
  const t = texto.trim();
  if (t.length < 3) return false;
  if (RE_VALOR_PURO.test(t) || RE_MASCARA.test(t)) return false;
  if (RE_FECHA.test(t) && t.replace(RE_FECHA, '').trim().length < 3) return false;
  if (/^[\d\s.,:$%*()-]+$/.test(t)) return false;
  return true;
}

// Fingerprint del layout (§10.3): labels estructurales de la página 1 con su
// posición cuantizada a una grilla de 5pt. Sin valores: es lo que hace
// pensable compartir la KB entre organizaciones sin filtrar datos de nadie.
export function fingerprintLayout(itemsPagina1) {
  const vistos = new Set();
  const fp = [];
  for (const it of itemsPagina1) {
    if (!esLabel(it.texto ?? '')) continue;
    const t = normalizar(it.texto);
    const x = Math.round(it.x / CUANTIA_PT) * CUANTIA_PT;
    const y = Math.round(it.y / CUANTIA_PT) * CUANTIA_PT;
    const clave = `${t}@${x}@${y}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    fp.push({ t, x, y });
    if (fp.length >= MAX_LABELS_FP) break;
  }
  return fp;
}

export function huellaDe(fingerprint) {
  if (!fingerprint?.length) return null;
  const base = fingerprint
    .map((e) => `${e.t}@${e.x}@${e.y}`)
    .sort()
    .join('|');
  return createHash('sha256').update(base).digest('hex').slice(0, 24);
}

// Fracción de las entradas del fingerprint de la KB presentes en el documento
// (texto exacto normalizado, posición dentro del juego de layout).
export function similitud(fpDoc, fpKb) {
  if (!fpKb?.length || !fpDoc?.length) return 0;
  let presentes = 0;
  for (const e of fpKb) {
    const hit = fpDoc.some(
      (d) =>
        d.t === e.t &&
        Math.abs(d.x - e.x) <= TOLERANCIA_FP_PT &&
        Math.abs(d.y - e.y) <= TOLERANCIA_FP_PT,
    );
    if (hit) presentes++;
  }
  return presentes / fpKb.length;
}

// CUIT en cualquier formato ("30-71786628-9" / "30717866289"): solo dígitos.
export function cuitEnTexto(texto, cuit) {
  if (!texto || !cuit) return false;
  const digitos = String(cuit).replace(/\D/g, '');
  return digitos.length === 11 && String(texto).replace(/\D/g, '').includes(digitos);
}

// Reconocimiento contra la KB (§10.2 camino 1 con lo aprendido):
//   1. CUIT en el texto → identidad fuerte, no necesita posiciones (salva los
//      docs en fallback plain-text, donde no hay fingerprint);
//   2. fingerprint de layout → estructura, para emisores sin CUIT visible.
export function coincidirKb({ texto = '', items = [] }, entradas) {
  for (const e of entradas) {
    if (e.cuit && cuitEnTexto(texto, e.cuit)) return { entrada: e, via: 'cuit', score: 1 };
  }
  if (items.length > 0) {
    const fpDoc = fingerprintLayout(items);
    let mejor = null;
    for (const e of entradas) {
      const score = similitud(fpDoc, e.fingerprint ?? []);
      if (score >= UMBRAL_FINGERPRINT && (!mejor || score > mejor.score)) {
        mejor = { entrada: e, via: 'fingerprint', score };
      }
    }
    if (mejor) return mejor;
  }
  return null;
}

// El label más cercano a la izquierda en la misma fila (contexto del valor,
// para el fallback por label y para que la ancla sea legible por un humano).
function etiquetaCercana(items, it) {
  const candidatos = items
    .filter(
      (o) =>
        o.idx !== it.idx &&
        o.pagina === it.pagina &&
        Math.abs(o.y - it.y) <= Math.max(2, (it.fontSize ?? 8) / 2) &&
        o.x < it.x,
    )
    .sort((a, b) => b.x - a.x);
  return candidatos[0]?.texto.trim() ?? null;
}

// Replay de anclas aprendidas (§10.3): el valor de cada campo vive donde
// vivía cuando el humano lo confirmó. Fallback por label: si el layout movió
// las filas pero el label sigue, el valor es el ítem a su derecha.
export function extraerConAnclas(items, anclas) {
  const campos = [];
  for (const a of anclas ?? []) {
    let hit = items
      .filter(
        (it) =>
          it.pagina === a.pagina &&
          Math.abs(it.x - a.x) <= TOLERANCIA_ANCLA_PT &&
          Math.abs(it.y - a.y) <= TOLERANCIA_ANCLA_PT,
      )
      .sort(
        (p, q) =>
          Math.abs(p.x - a.x) + Math.abs(p.y - a.y) - (Math.abs(q.x - a.x) + Math.abs(q.y - a.y)),
      )[0];

    if (!hit && a.label) {
      const q = normalizar(a.label);
      const labelIt = items
        .filter((it) => normalizar(it.texto) === q)
        .sort((a2, b2) => b2.y - a2.y)[0];
      if (labelIt) {
        hit = items
          .filter(
            (it) =>
              it.idx !== labelIt.idx &&
              it.pagina === labelIt.pagina &&
              Math.abs(it.y - labelIt.y) <= Math.max(2, (labelIt.fontSize ?? 8) / 2) &&
              it.x > labelIt.x,
          )
          .sort((a2, b2) => a2.x - b2.x)[0];
      }
    }
    if (!hit) continue;

    const valor = hit.texto.trim();
    if (!valor || (a.label && normalizar(valor) === normalizar(a.label))) continue;
    campos.push({
      nombre: a.campo,
      valor,
      confianza: 'media',
      estrategia: 'kb',
      provenance: { idx: hit.idx },
      origen: 'maquina',
    });
  }
  return campos;
}

// ── Aprendizaje (se llama desde el confirm, §10.3) ─────────────────────────

// De los idxs de provenance de un campo de máquina, el ítem que ES el valor
// (el resto son labels). Fallback: el último idx (convención de los finders).
function itemDelValor(porIdx, provenance, valor) {
  const idxs = provenance?.idx != null ? [provenance.idx] : (provenance?.idxs ?? []);
  const items = idxs.map((i) => porIdx.get(i)).filter(Boolean);
  if (items.length === 0) return null;
  const v = String(valor).trim();
  return items.find((it) => it.texto.includes(v)) ?? items[items.length - 1];
}

// Localiza un valor confirmado por el humano en las posiciones del
// documento: por importe (parseo argentino/AFIP) o por fecha dd/mm/aaaa.
function localizarValor(pagina1, valor) {
  const v = String(valor).trim();
  const comoImporte = Number(v);
  if (!Number.isNaN(comoImporte) && /^\d+(\.\d{1,2})?$/.test(v)) {
    const hit = pagina1.find((it) => {
      const t = it.texto.trim();
      if (!RE_VALOR_PURO.test(t) && !RE_VALOR_PURO.test(t.replace(/\s/g, ''))) return false;
      const n = parseImporte(t);
      return !Number.isNaN(n) && Math.abs(n - comoImporte) < 0.005;
    });
    if (hit) return hit;
  }
  return pagina1.find((it) => it.texto.includes(v)) ?? null;
}

function isoADDMMAAAA(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

// Prioridad de la evidencia: lo que el humano tocó vale más que lo que la
// máquina propuso y el humano no corrigió.
const PRIORIDAD_ORIGEN = {
  'maquina-confirmada': 1,
  click: 2,
  teclado: 2,
  correccion: 3,
  confirmacion: 3,
};

// Construye la entrada de KB que deja una confirmación (§10.3):
//   · fingerprint del layout (labels + posiciones, sin valores);
//   · anclas: campos de máquina confirmados (su provenance queda validada),
//     asignaciones por click/teclado del humano, correcciones, y los campos
//     semánticos del gasto (monto, fechaGasto) localizados en el documento;
//   · identidad del emisor (CUIT ↔ nombre ↔ fingerprint) y destino;
//   · resultado de las verificaciones estructurales (calidad por emisor).
// Devuelve null si no hay nada con qué anclar la identidad (sin fingerprint
// ni CUIT): no se aprende nada que no se pueda reconocer después.
export function construirEntradaKb({ sobre, camposEditados, campos, proveedor, destino }) {
  const posiciones = sobre?.crudo?.positions ?? [];
  const pagina1 = posiciones.filter((p) => p.pagina === 1);
  const fingerprint = pagina1.length > 0 ? fingerprintLayout(pagina1) : [];
  const huella = huellaDe(fingerprint);
  const cuit = proveedor?.cuit ?? null;
  if (!huella && !cuit) return null;

  const porIdx = new Map(posiciones.map((p) => [p.idx, p]));
  const anclasPorCampo = new Map();
  const agregar = (ancla) => {
    if (!ancla?.campo || ancla.x == null || ancla.y == null) return;
    const previa = anclasPorCampo.get(ancla.campo);
    if (
      !previa ||
      (PRIORIDAD_ORIGEN[ancla.origen] ?? 0) >= (PRIORIDAD_ORIGEN[previa.origen] ?? 0)
    ) {
      anclasPorCampo.set(ancla.campo, ancla);
    }
  };

  // 1. Campos de máquina con provenance que el humano vio y NO corrigió:
  //    la posición del valor queda validada.
  for (const c of sobre?.campos ?? []) {
    if (typeof c.valor !== 'string' && typeof c.valor !== 'number') continue;
    if (!c.provenance) continue;
    const it = itemDelValor(porIdx, c.provenance, c.valor);
    if (!it) continue;
    agregar({
      campo: c.nombre,
      pagina: it.pagina,
      x: it.x,
      y: it.y,
      label: etiquetaCercana(pagina1, it),
      origen: 'maquina-confirmada',
      estrategia: c.estrategia ?? null,
    });
  }

  // 2. Lo que el humano tocó (§10.3: "cada campo que el humano asignó por
  //    click o corrigió → label + coordenada").
  for (const [campo, edit] of Object.entries(camposEditados ?? {})) {
    if (!edit || typeof edit !== 'object') continue;
    if (typeof edit.idx === 'number') {
      // Asignación de la mesa (Paso ②): { valor, origen: 'click'|'teclado', idx }.
      const it = porIdx.get(edit.idx);
      if (!it) continue;
      agregar({
        campo,
        pagina: it.pagina,
        x: it.x,
        y: it.y,
        label: etiquetaCercana(pagina1, it),
        origen: edit.origen ?? 'click',
      });
    } else if (edit.tocado === true && edit.humano != null) {
      // Corrección semántica: { maquina, humano, tocado } — el valor final
      // del humano se localiza en el documento.
      const it = localizarValor(pagina1, edit.humano);
      if (!it) continue;
      agregar({
        campo,
        pagina: it.pagina,
        x: it.x,
        y: it.y,
        label: etiquetaCercana(pagina1, it),
        origen: 'correccion',
      });
    }
  }

  // 3. Los campos semánticos del gasto: el monto y la fecha CONFIRMADOS son
  //    la verdad validada — su posición es la ancla más confiable que hay.
  if (campos?.monto != null) {
    const it = localizarValor(pagina1, campos.monto);
    if (it) {
      agregar({
        campo: 'monto',
        pagina: it.pagina,
        x: it.x,
        y: it.y,
        label: etiquetaCercana(pagina1, it),
        origen: 'confirmacion',
      });
    }
  }
  const fechaDoc = isoADDMMAAAA(campos?.fechaGasto);
  if (fechaDoc) {
    const it = pagina1.find((p) => p.texto.includes(fechaDoc));
    if (it) {
      agregar({
        campo: 'fechaGasto',
        pagina: it.pagina,
        x: it.x,
        y: it.y,
        label: etiquetaCercana(pagina1, it),
        origen: 'confirmacion',
      });
    }
  }

  return {
    huella,
    fingerprint: fingerprint.length > 0 ? fingerprint : null,
    cuit,
    nombre: proveedor?.razonSocial ?? null,
    destino: destino ?? null,
    anclas: [...anclasPorCampo.values()],
    verificaciones: sobre?.estructura?.verificaciones ?? null,
  };
}

// Merge de anclas al re-aprender sobre una entrada existente: las nuevas
// ganan campo por campo (la evidencia más reciente es la mejor).
export function mergeAnclas(viejas, nuevas) {
  const porCampo = new Map((viejas ?? []).map((a) => [a.campo, a]));
  for (const a of nuevas ?? []) porCampo.set(a.campo, a);
  return [...porCampo.values()];
}
