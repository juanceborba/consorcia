// services/docproc/reparar.js — Reparo de coordenadas degradadas cruzando
// con pdf.js (PRD-05-08 §6.8, opción c — "pasa de recomendación a necesidad
// demostrada").
//
// El problema medido: pdf-inspector devuelve coordenadas sin sentido en
// algunos PDFs (text matrices escaladas que no aplica — en gas, 253/495
// ítems de la página 1 caen fuera de página; x hasta ~12.400 sobre 595pt).
// El TEXTO y los valores salen correctos; lo que se degrada es la provenance
// visual. pdf.js `getTextContent()` lee las mismas matrices bien.
//
// Estrategia (validada sobre gas.pdf, 2026-08-11):
//   1. match exacto por texto normalizado (cola por texto, en orden);
//   2. match por substring (pdf.js parte ítems que pdf-inspector une);
//      gana el candidato de longitud más cercana;
//   3. las coordenadas son directamente las de pdf.js (baseline y): la
//      calibración sobre los ítems válidos da dy = 0 mediana;
//   4. sanity: si el candidato cae fuera de la página, se rechaza.
// Resultado medido en gas.pdf: 86% reparado en la página degradada y el %
// de ítems fuera de página baja del 51% al 14% — bajo el umbral del 20%.

import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const norm = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

// TextContent de una página → candidatos { x, y, ancho } por ítem.
function candidatosDe(tc, paginaPt) {
  return tc.items
    .filter((it) => it.str.trim())
    .map((it) => ({
      texto: it.str,
      x: it.transform[4],
      y: it.transform[5],
      ancho: it.width,
      dentro:
        it.transform[4] >= 0 &&
        it.transform[5] >= 0 &&
        it.transform[4] <= paginaPt.ancho &&
        it.transform[5] <= paginaPt.alto,
    }));
}

// Repara las coordenadas de `items` (salida de mapearItems, todas las
// páginas) cruzando con pdf.js. Devuelve { items, stats } con los ítems
// reemplazados in-place por copia (el idx se conserva: la provenance sigue
// apuntando al mismo ítem).
export async function repararCoordenadas(buffer, items) {
  const doc = await getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/',
  }).promise;

  const stats = { exacto: 0, substring: 0, sinMatch: 0, rechazados: 0 };
  const paginas = [...new Set(items.map((it) => it.pagina))];
  const reparados = [...items];

  for (const pagina of paginas) {
    const page = await doc.getPage(pagina);
    const vp = page.getViewport({ scale: 1 });
    const paginaPt = { ancho: vp.width, alto: vp.height };
    const candidatos = candidatosDe(await page.getTextContent(), paginaPt);

    // 1. Cola por texto exacto normalizado.
    const porTexto = new Map();
    for (const c of candidatos) {
      const k = norm(c.texto);
      if (!porTexto.has(k)) porTexto.set(k, []);
      porTexto.get(k).push(c);
    }

    const asignar = (entrada, c) => {
      if (!c.dentro) {
        stats.rechazados += 1;
        return; // sanity: un candidato fuera de página no repara nada
      }
      entrada.x = c.x;
      entrada.y = c.y;
      if (c.ancho > 0) entrada.ancho = c.ancho;
    };

    const indicesPagina = items
      .map((it, idx) => ({ it, idx }))
      .filter(({ it }) => it.pagina === pagina);
    const resto = [];
    for (const { it, idx } of indicesPagina) {
      const cola = porTexto.get(norm(it.texto));
      if (cola?.length) {
        asignar(reparados[idx], cola.shift());
        stats.exacto += 1;
      } else {
        resto.push({ it, idx });
      }
    }

    // 2. Substring: el texto de uno contiene al del otro (cortes distintos).
    const usados = new Set();
    for (const { it, idx } of resto) {
      const t = norm(it.texto);
      const candidato = candidatos
        .filter(
          (c) =>
            !usados.has(c) &&
            c.dentro &&
            norm(c.texto).length >= 2 &&
            (t.includes(norm(c.texto)) || norm(c.texto).includes(t)),
        )
        .sort(
          (a, b) => Math.abs(a.texto.length - it.texto.length) - Math.abs(b.texto.length - it.texto.length),
        )[0];
      if (candidato) {
        usados.add(candidato);
        asignar(reparados[idx], candidato);
        stats.substring += 1;
      } else {
        stats.sinMatch += 1;
      }
    }
  }

  return { items: reparados, stats };
}
