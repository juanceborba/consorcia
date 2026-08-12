// services/docproc/index.js — Procesador de documentos agnóstico (EPIC-02 §10).
//
// Entrada: bytes de un archivo. Salida: el JSON normalizado de §10.1 (que
// evoluciona el sobre de PRD-05-08 §8.2). NO sabe de gastos, rubros,
// proveedores ni ConsorcIA: la integración vive en services/ingesta.
//
// Pipeline (PRD-05-08 §5):
//   sniffing por magic bytes → ¿imagen? → capa 2 (hoy: unsupported honesto)
//                            → ¿office? → anydoc (capa 1b)
//                            → ¿PDF? → classifyPdf → tres escalones
//                              (processPdf → extractText → capa 2)
//                              + extractTextWithPositions → estrategias
// Todo camino termina en el sobre: nunca en una excepción cruda (§8).

import { createHash } from 'node:crypto';
import {
  classifyPdf,
  processPdf,
  extractText,
  extractTextWithPositions,
} from '@firecrawl/pdf-inspector';
import * as anydoc from '@firecrawl/anydoc';
import { detectarFormato, esImagen } from './formato.js';
import { EMISORES, detectarEmisor, detectarTipologia, CAMPOS_GENERICOS_AFIP } from './emisores.js';
import { asignarItems } from './areas.js';
import { coincidirKb, extraerConAnclas, fingerprintLayout, huellaDe } from './kb.js';
import { repararCoordenadas } from './reparar.js';
import {
  paresDetalle,
  paresVencimientos,
  planCuotas,
  planPorBloques,
  verificarPlan,
  buscarTotalComprobante,
  vencimientoUnico,
  extraerLabelValor,
} from './pares.js';

// Sin pdf.js en el backend no hay alto de página confiable; la degradación
// (PRD-05-08 §6.8: ítems con coordenadas sin sentido, caso gas 334/495) se
// detecta contra un techo razonable de página (ningún A4 supera ~1.200pt; el
// gas degradado llega a 12.439).
const TECHO_PAGINA_PT = 1500;
const UMBRAL_DEGRADACION = 0.2;

function mapearItems(posiciones, { soloPagina1 = false } = {}) {
  return posiciones
    .filter((it) => it.itemType === 'Text' && (!soloPagina1 || it.page === 1))
    .map((it, idx) => ({
      idx,
      texto: it.text,
      pagina: it.page,
      x: it.x,
      y: it.y,
      ancho: it.width,
      alto: it.height,
      fontSize: it.fontSize,
      itemType: it.itemType,
    }));
}

function medirDegradacion(textos) {
  if (textos.length === 0) return { degradada: false, pctFuera: 0 };
  const fuera = textos.filter(
    (it) => it.x < 0 || it.y < 0 || it.x > TECHO_PAGINA_PT || it.y > TECHO_PAGINA_PT,
  ).length;
  const pctFuera = Math.round((fuera / textos.length) * 100);
  return { degradada: fuera / textos.length > UMBRAL_DEGRADACION, pctFuera };
}

// El modelo del documento (misma lógica que el prototipo): áreas por anclas
// + extracción según la estrategia declarada del emisor.
function construirModelo(textos, emisor) {
  const { areas, sinClasificar, anclaIdxs } = asignarItems(textos, emisor, null);
  const areaDetalle = areas.find((a) => a.id === 'detalle');
  const areaVenc = areas.find((a) => a.id === 'vencimientos');
  const pares = areaDetalle ? paresDetalle(areaDetalle.items, anclaIdxs) : [];
  const total = buscarTotalComprobante(textos);
  let plan = null;
  let vencUnico = null;
  if (emisor.estrategiaVencimiento === 'pares') plan = planCuotas(paresVencimientos(areaVenc.items));
  if (emisor.estrategiaVencimiento === 'bloques') plan = planPorBloques(areaVenc.items);
  if (emisor.estrategiaVencimiento === 'unico') vencUnico = vencimientoUnico(textos);
  return {
    areas: areas.map((a) => ({
      id: a.id,
      etiqueta: a.etiqueta,
      tipo: a.tipo ?? null,
      virtual: a.virtual ?? false,
      bandas: a.bandas,
      campos: a.items.map((it) => ({ valor: it.texto.trim(), provenance: { idx: it.idx } })),
    })),
    sinClasificar: sinClasificar.length,
    pares,
    total,
    plan,
    vencUnico,
    verificaciones: plan && total ? [{ regla: 'plan=total', ...verificarPlan(plan, total) }] : [],
    proveedorExtraido: emisor.camposProveedor
      ? extraerLabelValor(textos, emisor.camposProveedor)
      : null,
  };
}

// Sobre vacío para los caminos que no llegan a extracción (§8.1).
function sobreBase({ nombre, buffer, formato }) {
  return {
    documento: {
      nombre,
      hash: createHash('sha256').update(buffer).digest('hex'),
      formato,
      paginas: null,
      motor: null,
      capa: null,
      rutaExtraccion: null,
      degradacion: null,
    },
    tipologia: { esNueva: true, emisor: null, fingerprint: null, confianzaTipologia: 'baja' },
    estructura: null,
    campos: [],
    crudo: {},
    status: 'manual_review_required',
    requiresManualReview: true,
    reviewReason: null,
  };
}

function sobreImagen(nombre, buffer, formato) {
  return {
    ...sobreBase({ nombre, buffer, formato }),
    status: 'unsupported_format',
    reviewReason: `El archivo es una imagen (${formato}): necesita OCR y la capa 2 todavía no está disponible. Podés cargarlo a mano con el documento a la vista.`,
  };
}

async function procesarPdf(nombre, buffer, kb = []) {
  const sobre = sobreBase({ nombre, buffer, formato: 'pdf' });
  sobre.documento.motor = 'pdf-inspector';
  sobre.documento.capa = '1a';

  // Clasificación (0.3–4.7ms medido, PRD-05-08 §6.1)
  let clasificacion;
  try {
    clasificacion = classifyPdf(buffer);
  } catch (e) {
    sobre.reviewReason = `No pudimos leer este PDF: ${e.message}. Podés cargarlo a mano con el documento a la vista.`;
    return sobre;
  }
  sobre.documento.paginas = clasificacion.pageCount;

  if (clasificacion.pdfType !== 'TextBased') {
    sobre.documento.degradacion = { tipo: 'escaneado', detalle: clasificacion.pdfType };
    sobre.reviewReason =
      'Este PDF es un escaneado o una imagen: necesita OCR y la capa 2 todavía no está disponible. Podés cargarlo a mano con el documento a la vista.';
    return sobre;
  }

  // Tres escalones (PRD-05-08 §6.5): markdown → texto plano → capa 2.
  try {
    const md = processPdf(buffer);
    sobre.crudo.markdown = typeof md === 'string' ? md : JSON.stringify(md);
    sobre.documento.rutaExtraccion = 'markdown';
  } catch {
    try {
      sobre.crudo.text = extractText(buffer);
      sobre.documento.rutaExtraccion = 'plain-text';
    } catch {
      sobre.reviewReason =
        'No pudimos extraer el texto de este PDF: necesita OCR y la capa 2 todavía no está disponible. Podés cargarlo a mano con el documento a la vista.';
      return sobre;
    }
  }

  // Posiciones: la base de áreas, pares y planes.
  let posiciones;
  try {
    posiciones = extractTextWithPositions(buffer);
  } catch {
    sobre.documento.degradacion = { tipo: 'sin-posiciones', detalle: 'extractTextWithPositions falló' };
  }

  let textos = posiciones ? mapearItems(posiciones, { soloPagina1: true }) : [];
  if (posiciones) {
    sobre.crudo.positions = mapearItems(posiciones);
    const { degradada, pctFuera } = medirDegradacion(textos);
    if (degradada) {
      // Reparo cruzando con pdf.js (PRD-05-08 §6.8, opción c): el texto es
      // correcto, lo degradado son las matrices de posición — pdf.js las lee
      // bien. Los ítems reparados reemplazan el crudo y la extracción.
      try {
        const { items: reparados, stats } = await repararCoordenadas(buffer, sobre.crudo.positions);
        const textosReparados = reparados.filter((it) => it.pagina === 1);
        const post = medirDegradacion(textosReparados);
        sobre.documento.reparacion = {
          motor: 'pdf.js',
          pctFueraAntes: pctFuera,
          pctFueraDespues: post.pctFuera,
          ...stats,
        };
        sobre.crudo.positions = reparados;
        textos = textosReparados;
        if (post.degradada) {
          sobre.documento.degradacion = {
            tipo: 'coordenadas',
            pctFuera: post.pctFuera,
            detalle: `${post.pctFuera}% de los ítems fuera de página tras el reparo con pdf.js: el resaltado exacto no está disponible`,
          };
        }
      } catch {
        // Si el reparo falla, se declara la degradación original (§6.8).
        sobre.documento.degradacion = {
          tipo: 'coordenadas',
          pctFuera,
          detalle: `${pctFuera}% de los ítems fuera de página: el resaltado exacto no está disponible`,
        };
      }
    }
  }

  // Tipología: primero la KB semilla. Si el emisor es desconocido —o conocido
  // pero sin estructura declarada (áreas vacías, ej. inisoft)— se consulta la
  // KB APRENDIDA (§10.3): identidad por CUIT en el texto (no necesita
  // posiciones) o por fingerprint de layout (estructura, sin valores).
  // Sin emisor, la TIPOLOGÍA se detecta por señales estructurales (§10.2).
  const emisorSemilla = textos.length > 0 ? detectarEmisor(textos) : null;
  const fingerprint = textos.length > 0 ? fingerprintLayout(textos) : null;
  const huella = huellaDe(fingerprint);
  const fpInfo = huella ? { huella, labels: fingerprint.length } : null;
  const textoPlano = sobre.crudo.markdown ?? sobre.crudo.text ?? '';
  const sinEstructuraDeclarada = !emisorSemilla || (emisorSemilla.areas?.length ?? 0) === 0;
  const kbMatch =
    sinEstructuraDeclarada && kb.length > 0
      ? coincidirKb({ texto: textoPlano, items: textos }, kb)
      : null;
  const emisor = emisorSemilla;
  const destinoSugerido = emisorSemilla
    ? null
    : textos.length > 0
      ? detectarTipologia(textos)
      : null;

  // Los finders agnósticos corren SIEMPRE (emisor conocido o no).
  const total = textos.length > 0 ? buscarTotalComprobante(textos) : null;
  const vencUnico = textos.length > 0 ? vencimientoUnico(textos) : null;

  let modelo = null;
  // Label-valor genérico para tipologías nuevas (§10.2 camino 2): los datos
  // de formulario del comprobante (razón social, CUIT, condición IVA…).
  let proveedorGenerico = null;
  if (emisor && textos.length > 0) {
    modelo = construirModelo(textos, emisor);
    sobre.tipologia = {
      esNueva: false,
      emisor: {
        id: emisor.id,
        nombre: emisor.nombre,
        cuit: emisor.cuit,
        notaVencimiento: emisor.notaVencimiento ?? null,
      },
      destinoSugerido: null,
      fingerprint: fpInfo,
      confianzaTipologia: 'alta',
    };
  } else if (kbMatch) {
    // Emisor reconocido por lo aprendido (§10.2 camino 1 con KB, §10.3).
    if (textos.length > 0) proveedorGenerico = extraerLabelValor(textos, CAMPOS_GENERICOS_AFIP);
    sobre.tipologia = {
      esNueva: false,
      emisor: {
        id: `kb:${kbMatch.entrada.huella ?? kbMatch.entrada.cuit}`,
        nombre: kbMatch.entrada.nombre,
        cuit: kbMatch.entrada.cuit,
        aprendido: true,
        via: kbMatch.via,
        confirmaciones: kbMatch.entrada.confirmaciones,
      },
      destinoSugerido: kbMatch.entrada.destino ?? destinoSugerido,
      fingerprint: fpInfo,
      confianzaTipologia: kbMatch.via === 'cuit' || kbMatch.score >= 0.85 ? 'alta' : 'media',
    };
  } else {
    if (textos.length > 0) proveedorGenerico = extraerLabelValor(textos, CAMPOS_GENERICOS_AFIP);
    sobre.tipologia.destinoSugerido = destinoSugerido;
    sobre.tipologia.fingerprint = fpInfo;
    sobre.tipologia.confianzaTipologia = total || vencUnico ? 'media' : 'baja';
  }

  sobre.estructura = modelo
    ? {
        areas: modelo.areas,
        pares: modelo.pares,
        plan: modelo.plan,
        vencimientoUnico: modelo.vencUnico,
        total: modelo.total,
        verificaciones: modelo.verificaciones,
        proveedorExtraido: modelo.proveedorExtraido,
      }
    : {
        areas: [],
        pares: [],
        plan: null,
        vencimientoUnico: vencUnico,
        total,
        verificaciones: [],
        proveedorExtraido: proveedorGenerico,
      };

  // Campos candidatos con provenance (la integración los mapea a entidades).
  const campos = [];
  if (emisor) campos.push({ nombre: 'cuitEmisor', valor: emisor.cuit, confianza: 'alta', estrategia: 'kb', origen: 'maquina' });
  const extraidos = modelo?.proveedorExtraido ?? proveedorGenerico;
  if (extraidos) {
    for (const [nombre, ext] of Object.entries(extraidos)) {
      campos.push({ nombre, valor: ext.valor, confianza: 'media', estrategia: 'label-valor', provenance: { idx: ext.idx }, origen: 'maquina' });
    }
  }
  const planEfectivo = modelo?.plan ?? null;
  const vencEfectivo = modelo?.vencUnico ?? (modelo ? null : vencUnico);
  const totalEfectivo = modelo?.total ?? total;
  if (planEfectivo?.length) {
    campos.push({ nombre: 'planVencimientos', valor: planEfectivo, confianza: 'alta', estrategia: emisor?.estrategiaVencimiento, origen: 'maquina' });
  }
  if (vencEfectivo) {
    campos.push({ nombre: 'vencimiento', valor: vencEfectivo.fecha, confianza: 'alta', estrategia: 'finder', provenance: { idxs: vencEfectivo.idxs }, origen: 'maquina' });
  }
  // El monto: del vencimiento si comparten fila, si no del total del
  // comprobante (caso AFIP estándar: el vto. vive arriba y el total abajo).
  const montoValor = vencEfectivo?.monto ?? totalEfectivo?.valor;
  if (montoValor) {
    campos.push({
      nombre: 'monto',
      valor: montoValor,
      confianza: vencEfectivo?.monto ? 'alta' : 'media',
      estrategia: 'finder',
      provenance: { idxs: (vencEfectivo?.monto ? vencEfectivo : totalEfectivo).idxs },
      origen: 'maquina',
    });
  }
  // Anclas aprendidas (§10.3): replay de las posiciones que el humano
  // confirmó en documentos anteriores del mismo emisor. No pisan lo que los
  // finders/estrategias ya produjeron — suman lo que falta.
  if (kbMatch && textos.length > 0) {
    for (const c of extraerConAnclas(textos, kbMatch.entrada.anclas)) {
      if (!campos.some((x) => x.nombre === c.nombre)) campos.push(c);
    }
  }
  sobre.campos = campos;

  // Estado del resultado (§8.1). Lo aprendido por KB queda en 'partial':
  // las anclas son replay con confianza media — el humano revisa siempre.
  const tieneCriticos = campos.some((c) => c.nombre === 'monto' || c.nombre === 'planVencimientos');
  sobre.status = tieneCriticos ? (emisor ? 'complete' : 'partial') : campos.length > 0 ? 'partial' : 'manual_review_required';
  sobre.requiresManualReview = sobre.status !== 'complete';
  if (sobre.status === 'partial' && !emisor) {
    sobre.reviewReason = kbMatch
      ? `Reconocemos este emisor por ${kbMatch.entrada.confirmaciones} confirmación(es) anterior(es): los campos vienen preconfigurados de lo aprendido, revisalos.`
      : 'Documento nuevo: detectamos algunos campos, pero no conocemos este emisor. Aprendemos de tu revisión.';
  }
  return sobre;
}

function procesarOffice(nombre, buffer) {
  const sobre = sobreBase({ nombre, buffer, formato: 'office' });
  sobre.documento.motor = 'anydoc';
  sobre.documento.capa = '1b';
  try {
    sobre.documento.formato = anydoc.formatFromBytes(buffer);
    sobre.crudo.markdown = anydoc.toMarkdown(buffer);
    sobre.documento.rutaExtraccion = 'markdown';
    sobre.status = 'partial';
    sobre.reviewReason = `Detectamos un documento ${sobre.documento.formato}: la ruta de planillas y Word todavía no mapea campos (PRD-05-08 §9). Revisá el contenido extraído.`;
  } catch (e) {
    sobre.status = 'unsupported_format';
    sobre.reviewReason = `No pudimos leer este archivo: ${e.message}. Podés cargarlo a mano.`;
  }
  return sobre;
}

// Punto de entrada único del servicio (§10.1). `kb` es la base de
// conocimiento aprendida de la organización (§10.3): datos planos cargados
// por la integración (services/ingesta/kb.js) — docproc no conoce la DB.
// Async: el reparo de coordenadas con pdf.js (§6.8) es asíncrono.
export async function procesarDocumento(buffer, { nombre = 'documento', kb = [] } = {}) {
  const formato = detectarFormato(buffer);
  if (formato === null) {
    return {
      ...sobreBase({ nombre, buffer, formato: null }),
      status: 'unsupported_format',
      reviewReason:
        'No reconocemos el formato de este archivo. Aceptamos PDF, imágenes (con carga manual) y documentos de office.',
    };
  }
  if (esImagen(formato)) return sobreImagen(nombre, buffer, formato);
  if (formato === 'zip-office') return procesarOffice(nombre, buffer);
  return procesarPdf(nombre, buffer, kb);
}
