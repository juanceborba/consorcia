// Detección de regiones por anclas (EPIC-02 §3.4, fuente "anclas declaradas
// en el registry"). Todo en espacio PDF nativo: y-up, puntos de 1/72".
//
// Región de un área = conjunto de bandas verticales. Cada ocurrencia de ancla
// abre una banda que baja hasta el tope de la siguiente ancla (de cualquier
// área). Si el área declara `fin`, su última banda termina en ese label en
// vez de seguir hasta el fondo de la página.

function norm(s) {
  return s.toLowerCase().replace(/\s+/g, ' ');
}

function buscar(items, texto) {
  const q = norm(texto);
  return items.filter((it) => norm(it.texto).includes(q));
}

// Resuelve las bandas de cada área. Devuelve las áreas con `bandas`
// ([{yBajo, yAlto}]) y los idx de los ítems ancla (para excluirlos de
// reconstrucciones posteriores).
export function resolverBandas(items, destino, altoPaginaPt) {
  // 1. Ocurrencias de ancla: {areaId, y, yTop, idx}
  const ocurrencias = [];
  const anclaIdxs = new Set();
  for (const area of destino.areas) {
    if (!area.anclas) continue; // áreas virtuales: sin banda, las llena el modelo
    for (const ancla of area.anclas) {
      let hallados = buscar(items, ancla.texto);
      // xMin: descarta ocurrencias a la izquierda del corte (ej. los cupones
      // del pie que repiten el label del área, en Aguas).
      if (ancla.xMin != null) hallados = hallados.filter((it) => it.x >= ancla.xMin);
      hallados.sort((a, b) => b.y - a.y);
      const elegidos = ancla.ocurrencias === 'todas' ? hallados : hallados.slice(0, 1);
      for (const it of elegidos) {
        ocurrencias.push({ areaId: area.id, yTop: it.y + it.alto, idx: it.idx });
        anclaIdxs.add(it.idx);
      }
      // Ancla no encontrada: el área queda sin esa banda (vacía pero visible).
    }
  }

  // 2. Ordenar de arriba hacia abajo (yTop descendente) y encadenar bandas.
  ocurrencias.sort((a, b) => b.yTop - a.yTop);
  const bandasPorArea = new Map(destino.areas.map((a) => [a.id, []]));
  ocurrencias.forEach((oc, i) => {
    const area = destino.areas.find((a) => a.id === oc.areaId);
    const siguiente = ocurrencias[i + 1];
    let yBajo;
    if (siguiente) {
      yBajo = siguiente.yTop;
    } else if (area.fin) {
      // La última banda del documento cierra en el label `fin` si existe.
      // El fin tiene que estar POR DEBAJO del ancla (puede haber ocurrencias
      // más arriba en la página, ej. "CAE" en la cabecera de un AFIP).
      const f = buscar(items, area.fin)
        .filter((it) => it.y < oc.yTop)
        .sort((a, b) => b.y - a.y)[0];
      yBajo = f ? f.y : 0;
    } else {
      yBajo = 0;
    }
    bandasPorArea.get(oc.areaId).push({ yBajo, yAlto: oc.yTop });
  });

  return { bandasPorArea, anclaIdxs };
}

// Asigna cada ítem a un área por contención: el centro Y del ítem cae en la
// banda y, si el área declara bandaX, el borde izquierdo del ítem cae en ella.
// Devuelve { areas: [{...area, bandas, items}], sinClasificar: [items] }.
export function asignarItems(items, destino, altoPaginaPt) {
  const { bandasPorArea, anclaIdxs } = resolverBandas(items, destino, altoPaginaPt);

  const areas = destino.areas.map((area) => ({
    ...area,
    bandas: bandasPorArea.get(area.id),
    items: [],
  }));
  const sinClasificar = [];

  for (const it of items) {
    const yCentro = it.y + it.alto / 2;
    const area = areas.find(
      (a) =>
        a.bandas.some((b) => yCentro > b.yBajo && yCentro <= b.yAlto) &&
        (!a.bandaX || (it.x >= a.bandaX[0] && it.x <= a.bandaX[1])),
    );
    if (area) area.items.push(it);
    else sinClasificar.push(it);
  }

  // Orden del documento: de arriba hacia abajo, izquierda a derecha.
  const ordenDocumento = (a, b) => b.y - a.y || a.x - b.x;
  for (const a of areas) a.items.sort(ordenDocumento);
  sinClasificar.sort(ordenDocumento);

  return { areas, sinClasificar, anclaIdxs };
}
