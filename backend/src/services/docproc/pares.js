// Reconstrucción de pares con bandas X/Y (PRD-05-08 §6.2): filas por
// proximidad de Y, columnas por X. Todo sobre ítems ya asignados a un área.
import { RE_FECHA, RE_VALOR, RE_VALOR_PURO, normalizarCondicionIva } from './emisores.js';

// Agrupa ítems en filas por proximidad de Y (tolerancia ~fontSize/2, mínimo
// 2pt). Devuelve filas ordenadas de arriba hacia abajo, ítems por X dentro.
export function filas(items) {
  const ordenados = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const out = [];
  for (const it of ordenados) {
    const tol = Math.max(2, it.fontSize / 2);
    const fila = out[out.length - 1];
    if (fila && Math.abs(it.y - fila.y) <= tol) {
      fila.items.push(it);
    } else {
      out.push({ y: it.y, items: [it] });
    }
  }
  for (const f of out) f.items.sort((a, b) => a.x - b.x);
  return out;
}

// Área detalle → pares label + valor. El valor es el último ítem numérico de
// la fila (regex de importe argentino, posiblemente enmascarado con `*`).
// Casos reales de la factura EPE:
// - "Cuota de servicio : 2042,92 $/Mes" + "$****4.085,84" (dos ítems)
// - "Importe Básico  :    $****85.549,38" (label y valor en un solo ítem)
// - "CONSUMIDOR FINAL" (fila sin valor: es la primera mitad del label de la
//   fila siguiente, "(21,00% sobre básico más C.A.P)" → se antepone)
export function paresDetalle(itemsDetalle, anclaIdxs) {
  const pares = [];
  let labelPendiente = '';

  for (const fila of filas(itemsDetalle)) {
    // Fila del ancla ("Detalle de Facturación" + header "Importe"): entera
    // fuera — no es un par y su header no es label de nada.
    if (fila.items.some((it) => anclaIdxs.has(it.idx))) continue;
    const filaItems = fila.items;
    if (filaItems.length === 0) continue;

    // Buscar el valor de derecha a izquierda: ítem puro o embebido.
    let valor = null;
    let valorIdx = null;
    let labelItems = filaItems;
    let labelInline = null;
    for (let i = filaItems.length - 1; i >= 0; i--) {
      const it = filaItems[i];
      if (RE_VALOR_PURO.test(it.texto.trim())) {
        valor = it.texto.trim();
        valorIdx = it.idx;
        labelItems = filaItems.slice(0, i);
        break;
      }
      const m = it.texto.match(RE_VALOR);
      if (m) {
        // Label y valor en el mismo ítem ("Importe Básico : $****85.549,38").
        valor = m[0];
        valorIdx = it.idx;
        labelInline = it.texto.slice(0, m.index).trim();
        labelItems = filaItems.slice(0, i);
        break;
      }
    }

    if (valor === null) {
      // Fila sin valor: label partido, se antepone a la fila siguiente.
      labelPendiente = `${labelPendiente} ${filaItems.map((it) => it.texto.trim()).join(' ')}`.trim();
      continue;
    }

    const label = [labelPendiente, ...labelItems.map((it) => it.texto.trim()), labelInline]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    labelPendiente = '';
    pares.push({
      label,
      valor,
      idxs: [...labelItems.map((it) => it.idx), valorIdx],
    });
  }
  return pares;
}

// Área vencimientos → pares (etiqueta, fecha, importe) elegibles como UNIDAD
// (EPIC-02 §3.4: el humano elige el par, nunca fecha suelta).
// Fuentes en la factura EPE: la tabla "Fecha de Vencimiento" del encabezado
// (Cuota 1 / Cuota 2) y los bloques "Vencimiento con Recargo".
export function paresVencimientos(itemsVenc) {
  const pares = [];
  const listaFilas = filas(itemsVenc);

  listaFilas.forEach((fila, iFila) => {
    for (const it of fila.items) {
      const mFecha = it.texto.match(RE_FECHA);
      if (!mFecha) continue;

      // Importe: otro ítem de la misma fila que sea un valor puro.
      const itValor = fila.items.find((o) => o.idx !== it.idx && RE_VALOR_PURO.test(o.texto.trim()));
      if (!itValor) continue;

      // Etiqueta: lo que queda del texto del ítem fecha ("Cuota 1" de
      // "Cuota 1 15/09/2025"); si no queda nada ("Fecha: 25/09/2025"), el
      // encabezado "…Cuota N" más cercano hacia arriba.
      let etiqueta = it.texto
        .replace(RE_FECHA, '')
        .replace(/fecha\s*:?/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!etiqueta) {
        for (let j = iFila - 1; j >= 0; j--) {
          const header = listaFilas[j].items.find((o) => /cuota/i.test(o.texto));
          if (header) {
            etiqueta = header.texto.replace(/\s+/g, ' ').trim();
            break;
          }
        }
      }

      pares.push({
        id: `par-${pares.length}`,
        etiqueta,
        fecha: mFecha[0],
        importe: itValor.texto.trim(),
        idxs: [it.idx, itValor.idx],
      });
    }
  });
  return pares;
}

// ── Estrategia label-valor (EPIC-02 §3.6) ─────────────────────────────────
// "Label que termina en ':' → valor asociado", para campos de formulario no
// críticos (datos del proveedor en comprobantes AFIP). Tres variantes que el
// corpus impone:
//   1. inline:  "IVA:Responsable Inscripto" (valor en el mismo ítem)
//   2. derecha: "Fecha:"  "12/11/2024" (ítem siguiente en la misma fila)
//   3. debajo:  "VENCIMIENTO:" / "03/08/2026" (fila siguiente, alineado por X)
// Cada campo extraído arrastra provenance (idx del ítem valor + variante).
// No para campos críticos (esos van por finders) ni sobre geometría degradada.
//
// La variante derecha CONCATENA: los valores largos (un domicilio como
// "Catamarca 3527 Piso:1 Dpto:OF. - Rosario Norte, Santa Fe") abarcan varios
// ítems y hasta DOS líneas. Reglas del corpus:
//   · se corta al llegar a un LABEL (declarado, o cualquier ítem que termina
//     en ':' — "Fecha de Inicio de Actividades:" no está declarado y corta);
//   · los valores atómicos (fecha, importe, código corto) son un solo ítem:
//     una fecha no se traga el "ORIGINAL" que le sigue en la fila;
//   · la continuación en la línea de abajo se suma si está alineada por X
//     con el inicio del valor ("Norte, Santa Fe" bajo "Catamarca 3527 …").
const esValorAtomico = (t) => {
  const s = t.trim();
  return RE_FECHA.test(s) || RE_VALOR_PURO.test(s) || /^\S{1,4}$/.test(s);
};
const pareceLabel = (t, labelsStop, norm) => {
  const s = norm(t);
  return s.endsWith(':') || t.trim().endsWith(':') || labelsStop.some((l) => s.startsWith(l));
};

export function extraerLabelValor(items, campos) {
  const norm = (s) =>
    s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/\s+/g, ' ').trim();
  const listaFilas = filas(items);
  // Labels declarados: el corte de la concatenación derecha.
  const labelsStop = campos.map((c) => norm(c.label.replace(/:$/, '')));
  const out = {};

  for (const { campo, label } of campos) {
    const q = norm(label.replace(/:$/, ''));
    // Ocurrencia "primera": la más arriba de la página (el CUIT del emisor
    // está por encima del CUIT del cliente).
    const it = items
      .filter((o) => norm(o.texto).startsWith(q))
      .sort((a, b) => b.y - a.y)[0];
    if (!it) continue;

    // 1. inline: el ítem continúa después de los dos puntos.
    const resto = it.texto.includes(':') ? it.texto.slice(it.texto.indexOf(':') + 1).trim() : '';
    if (resto) {
      out[campo] = { valor: resto, idx: it.idx, variante: 'inline' };
      continue;
    }

    // 2. derecha: los ítems a la derecha en la misma fila, hasta el próximo
    // label (declarado o con ':' final). Un valor atómico es un solo ítem.
    const fila = listaFilas.find((f) => f.items.some((o) => o.idx === it.idx));
    const derecha =
      fila?.items.filter((o) => o.idx !== it.idx && o.x > it.x).sort((a, b) => a.x - b.x) ?? [];
    const partes = [];
    for (const o of derecha) {
      if (pareceLabel(o.texto, labelsStop, norm)) break;
      if (partes.length > 0 && esValorAtomico(partes[0])) break;
      partes.push(o.texto.trim());
    }
    if (partes.length > 0) {
      // Continuación en la línea de abajo, alineada por X con el inicio del
      // valor (domicilios de dos líneas). No aplica a valores atómicos, y la
      // línea continuada tiene que ser TEXTO LIBRE (letras y más de una
      // palabra): un código o número suelto debajo es el valor de OTRO campo
      // (el Ing. Brutos bajo el CUIT en el layout de Benitez).
      if (!esValorAtomico(partes[0])) {
        const esTextoLibre = (t) => /[a-záéíóúñ]/i.test(t) && /\S\s+\S/.test(t.trim());
        const primero = derecha.find((o) => o.texto.trim() === partes[0]) ?? derecha[0];
        const continuacion = items
          .filter(
            (o) =>
              o.idx !== primero.idx &&
              o.y < primero.y &&
              primero.y - o.y < 30 &&
              Math.abs(o.x - primero.x) < 15 &&
              !pareceLabel(o.texto, labelsStop, norm) &&
              !esValorAtomico(o.texto) &&
              esTextoLibre(o.texto),
          )
          .sort((a, b) => b.y - a.y)
          .slice(0, 2);
        for (const o of continuacion) partes.push(o.texto.trim());
      }
      out[campo] = { valor: partes.join(' '), idx: derecha[0].idx, variante: 'derecha' };
      continue;
    }

    // 3. debajo: el más cercano hacia abajo, alineado por X (tolerancias del corpus).
    const debajo = items
      .filter((o) => o.idx !== it.idx && o.y < it.y && it.y - o.y < 40 && Math.abs(o.x - it.x) < 40)
      .sort((a, b) => b.y - a.y)[0];
    if (debajo) out[campo] = { valor: debajo.texto.trim(), idx: debajo.idx, variante: 'debajo' };
  }

  // La condición frente al IVA viaja además NORMALIZADA (código canónico
  // AFIP): el alta del proveedor la persiste así, no como texto libre.
  if (out.condicionIva) {
    out.condicionIva = {
      ...out.condicionIva,
      valorNorm: normalizarCondicionIva(out.condicionIva.valor),
    };
  }
  return out;
}

// ── Plan de cuotas (EPIC-02 §3.7) ─────────────────────────────────────────
// Los "4 candidatos" de la factura EPE no son ambigüedad: son 2 cuotas, cada
// una con su vencimiento y su variante con recargo. El área vencimientos con
// estructura `cuotas` muestra el plan como tabla para confirmar, no chips.

// "$*65.153,11" / "$**130.306,21" → 65153.11 / 130306.21
// (miles con punto, decimales con coma, posible prefijo $ y enmascarado *).
// Formato AFIP: "1460000.00" (punto decimal, sin miles) → 1460000.
export function parseImporte(s) {
  const str = String(s).trim();
  if (str.includes(',')) return Number.parseFloat(str.replace(/[$*.\s]/g, '').replace(',', '.'));
  return Number.parseFloat(str.replace(/[$*\s]/g, ''));
}

// 130306.21 → "$130.306,21"
export function formatearImporte(n) {
  const [ent, dec] = n.toFixed(2).split('.');
  return `$${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}

// Agrupa los pares (etiqueta, fecha, importe) en cuotas: el par "Cuota N" y
// su recargo "Vencimiento con Recargo Cuota N". Devuelve por cuota:
// { numero, fecha, monto, fechaRecargo, montoRecargo, idxs } con idxs de los
// 4 ítems (provenance para el hover de la fila).
export function planCuotas(pares) {
  const plan = [];
  for (const par of pares) {
    const m = par.etiqueta.match(/cuota\s+(\d+)/i);
    if (!m) continue;
    const numero = Number(m[1]);
    let cuota = plan.find((c) => c.numero === numero);
    if (!cuota) {
      cuota = { numero, fecha: null, monto: null, fechaRecargo: null, montoRecargo: null, idxs: [] };
      plan.push(cuota);
    }
    if (/recargo/i.test(par.etiqueta)) {
      cuota.fechaRecargo = par.fecha;
      cuota.montoRecargo = par.importe;
    } else {
      cuota.fecha = par.fecha;
      cuota.monto = par.importe;
    }
    cuota.idxs.push(...par.idxs);
  }
  return plan.sort((a, b) => a.numero - b.numero);
}

// Verificación aritmética (§3.7): Σ montos del plan contra el TOTAL del
// comprobante (salida de buscarTotalComprobante). Devuelve
// { suma, total, cierra, diferencia } en números.
export function verificarPlan(plan, total) {
  if (total == null || plan.length === 0) return null;
  const suma = plan.reduce((acc, c) => acc + parseImporte(c.monto), 0);
  const totalNum = parseImporte(total.valor);
  const diferencia = Math.round((totalNum - suma) * 100) / 100;
  return { suma, total: totalNum, cierra: Math.abs(diferencia) < 0.005, diferencia };
}

// Total del comprobante, agnóstico de emisor. Dos pasadas:
//   1. label ("TOTAL" / "TOTAL A PAGAR…" / "Importe Total…") y valor en la
//      MISMA fila — la máscara pura ("$ **********") se descarta sola porque
//      no tiene dígitos (§8.3 regla 4);
//   2. fallback AFIP: label e importe en filas vecinas alineadas por X.
// La pasada 1 prioriza la fila compartida porque emisores como Aguas repiten
// "IMPORTE TOTAL" por cuota con el valor en la fila vecina — el total del
// comprobante es el que convive con su valor.
export function buscarTotalComprobante(items) {
  const listaFilas = filas(items);
  const esLabelTotal = (t) => /^total$/i.test(t) || /^total a pagar|^importe total/i.test(t);

  for (const fila of listaFilas) {
    const labelIt = fila.items.find((it) => esLabelTotal(it.texto.trim()));
    if (!labelIt) continue;
    const puro = fila.items.find(
      (o) => o.idx !== labelIt.idx && RE_VALOR_PURO.test(o.texto.trim()),
    );
    if (puro) return { valor: puro.texto.trim(), idxs: [labelIt.idx, puro.idx] };
    const m = labelIt.texto.match(RE_VALOR);
    if (m) return { valor: m[0], idxs: [labelIt.idx] };
  }

  for (const [i, fila] of listaFilas.entries()) {
    const labelIt = fila.items.find((it) => esLabelTotal(it.texto.trim()));
    if (!labelIt) continue;
    const siguiente = listaFilas[i + 1];
    const debajo = siguiente?.items.find(
      (o) => RE_VALOR_PURO.test(o.texto.trim()) && Math.abs(o.x - labelIt.x) < 60,
    );
    if (debajo) return { valor: debajo.texto.trim(), idxs: [labelIt.idx, debajo.idx] };
  }
  return null;
}

// Vencimiento único, anclado al label: una fila con "vencimiento / vto /
// vence / a pagar" y una fecha. La fecha es inline en el label ("…hasta el
// 10/08/2026") o el primer ítem-fecha a la DERECHA del label — en el layout
// AFIP estándar la fila tiene tres fechas ("Período Facturado Desde … Hasta
// … Fecha de Vto. para el pago: 26/05/2023") y la que cuenta es la del label.
// Trampas excluidas por label: F.Vto. del CAE/CESP (no son vencimientos de
// pago). El monto es opcional: si no comparte fila, lo aporta el finder de
// total (caso AFIP estándar).
const RE_LABEL_VENC = /vencimiento|vto\.?|vence|a pagar/i;
const RE_TRAMPA_VENC = /cae|cesp/i;
export function vencimientoUnico(items) {
  for (const fila of filas(items)) {
    const itLabel = fila.items.find(
      (it) => RE_LABEL_VENC.test(it.texto) && !RE_TRAMPA_VENC.test(it.texto),
    );
    if (!itLabel) continue;

    let fecha = itLabel.texto.match(RE_FECHA)?.[0] ?? null;
    let idxFecha = fecha ? itLabel.idx : null;
    if (!fecha) {
      const itFecha = fila.items.find((o) => o.x > itLabel.x && RE_FECHA.test(o.texto));
      if (itFecha) {
        fecha = itFecha.texto.match(RE_FECHA)[0];
        idxFecha = itFecha.idx;
      }
    }
    if (!fecha) continue;

    const itValor = fila.items.find(
      (o) => o.idx !== idxFecha && RE_VALOR_PURO.test(o.texto.trim()),
    );
    const mInline = itLabel.texto.match(RE_VALOR);
    const monto = itValor?.texto.trim() ?? mInline?.[0] ?? null;
    return {
      fecha,
      monto,
      idxs: [...new Set([itLabel.idx, idxFecha, itValor?.idx].filter((v) => v != null))],
    };
  }
  return null;
}

// Plan de cuotas por bloques (Aguas, §3.7): la fecha y el importe NO
// comparten fila — hay que agrupar por bloques "CUOTA N FECHA DE
// VENCIMIENTO …". En cada bloque: la primera fecha es el vencimiento, el
// primer importe el monto, la segunda fecha el límite con recargo y el
// último importe el total con recargo.
export function planPorBloques(itemsVenc) {
  const plan = [];
  let actual = null;
  for (const fila of filas(itemsVenc)) {
    const textoFila = fila.items.map((it) => it.texto).join(' ');
    const header = textoFila.match(/cuota\s+(\d+)/i);
    if (header) {
      actual = {
        numero: Number(header[1]),
        fechas: [],
        importes: [],
        idxs: [],
        fecha: null,
        monto: null,
        fechaRecargo: null,
        montoRecargo: null,
      };
      plan.push(actual);
    }
    if (!actual) continue;
    for (const it of fila.items) {
      const t = it.texto.trim();
      const mF = t.match(RE_FECHA);
      if (mF) {
        actual.fechas.push(mF[0]);
        actual.idxs.push(it.idx);
      } else if (RE_VALOR_PURO.test(t)) {
        actual.importes.push(t);
        actual.idxs.push(it.idx);
      }
    }
  }
  for (const c of plan) {
    c.fecha = c.fechas[0] ?? null;
    c.fechaRecargo = c.fechas[1] ?? null;
    c.monto = c.importes[0] ?? null;
    c.montoRecargo = c.importes[c.importes.length - 1] ?? null;
    delete c.fechas;
    delete c.importes;
  }
  return plan.filter((c) => c.fecha && c.monto).sort((a, b) => a.numero - b.numero);
}
