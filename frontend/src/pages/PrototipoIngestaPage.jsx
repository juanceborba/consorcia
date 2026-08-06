// frontend/src/pages/PrototipoIngestaPage.jsx — Prototipo EPIC-02 (B2 + B4)
// Iteración 5: multi-documento. El paso 1 muestra la cola de comprobantes
// (5 formatos reales del corpus) con detección de emisor por keywords;
// el usuario elige uno y el stepper sigue idem. El registry es por emisor
// (dato, §3.1/§3.4) y la estrategia de vencimientos varía:
//   EPE 'pares' / Aguas 'bloques' → plan de cuotas (§3.7)
//   Gas / Personal 'unico' → un (fecha, monto), con máscara descartada
//   AFIP 'ninguno' → lo crítico es el monto, promovido desde totales
import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { EMISORES, detectarEmisor } from './prototipo-ingesta/registry.js';
import { DOCUMENTOS } from './prototipo-ingesta/documentos.js';
import { asignarItems } from './prototipo-ingesta/areas.js';
import {
  paresDetalle,
  paresVencimientos,
  planCuotas,
  planPorBloques,
  verificarPlan,
  buscarTotalComprobante,
  vencimientoUnico,
  extraerLabelValor,
} from './prototipo-ingesta/pares.js';
import Paso1Soltar from './prototipo-ingesta/Paso1Soltar.jsx';
import Paso2Revisar from './prototipo-ingesta/Paso2Revisar.jsx';
import Paso3Depurar from './prototipo-ingesta/Paso3Depurar.jsx';
import Paso4Confirmar from './prototipo-ingesta/Paso4Confirmar.jsx';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const PASOS = [
  { n: 1, etiqueta: 'Soltar' },
  { n: 2, etiqueta: 'Revisar' },
  { n: 3, etiqueta: 'Depurar' },
  { n: 4, etiqueta: 'Confirmar' },
];

// Estima el ancho de un ítem cuyo width vino en 0 (bug de pdf-inspector
// 1.12.0 con algunas fuentes — PRD-05-08 §6.8). El origen y el alto son exactos.
function estimarAncho(texto, fontSize) {
  const canvas = estimarAncho._canvas || (estimarAncho._canvas = document.createElement('canvas'));
  const ctx = canvas.getContext('2d');
  ctx.font = `${fontSize}px sans-serif`;
  return ctx.measureText(texto).width;
}

// Construye el modelo del documento: áreas por anclas + extracción según la
// estrategia del emisor. Todo sobre página 1 (limitación del prototipo).
function construirModelo(textos, emisor, altoPt) {
  const { areas, sinClasificar, anclaIdxs } = asignarItems(textos, emisor, altoPt);
  const areaDetalle = areas.find((a) => a.id === 'detalle');
  const areaVenc = areas.find((a) => a.id === 'vencimientos');
  const paresDet = areaDetalle ? paresDetalle(areaDetalle.items, anclaIdxs) : [];
  const total = buscarTotalComprobante(textos);
  let plan = null;
  let vencUnico = null;
  if (emisor.estrategiaVencimiento === 'pares') plan = planCuotas(paresVencimientos(areaVenc.items));
  if (emisor.estrategiaVencimiento === 'bloques') plan = planPorBloques(areaVenc.items);
  if (emisor.estrategiaVencimiento === 'unico') vencUnico = vencimientoUnico(textos);
  return {
    areas,
    sinClasificar,
    paresDet,
    total,
    plan,
    vencUnico,
    verificacionPlan: plan ? verificarPlan(plan, total) : null,
    // Estrategia label-valor (§3.6): datos del proveedor nuevo desde el doc.
    proveedorExtraido: emisor.camposProveedor
      ? extraerLabelValor(textos, emisor.camposProveedor)
      : null,
  };
}

function semillaEstado(emisor, modelo) {
  return {
    destino: emisor.destino,
    planVencimientos: modelo.plan,
    planConfirmado: false,
    vencimientoUnico: modelo.vencUnico,
    vencimientoConfirmado: false,
    montoPromovido: null, // AFIP: promoción explícita desde totales (§3.6)
    camposEditados: {},
    rubro: emisor.rubro,
    subrubro: emisor.subrubro,
    categoria: 'A',
    cuotas: 1,
  };
}

export default function PrototipoIngestaPage() {
  const [paso, setPaso] = useState(1);
  const [maxPaso, setMaxPaso] = useState(1);
  const [docId, setDocId] = useState(null); // selección en la cola
  const [cargado, setCargado] = useState(null); // { doc, emisor, page, paginaPt, modelo }
  const [estado, setEstado] = useState(null);
  const [creado, setCreado] = useState(null); // null | {id} | 'eliminado'
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const cacheRef = useRef({}); // pdfDoc por docId

  // Gate del paso Revisar según la estrategia del emisor (§3.6/§3.7).
  const gateRevisarResuelto = () => {
    if (!cargado || !estado) return false;
    const { gate } = cargado.emisor;
    if (gate === 'plan') return estado.planConfirmado;
    if (gate === 'vencimiento') return estado.vencimientoConfirmado;
    if (gate === 'monto') return estado.montoPromovido != null;
    return true;
  };

  const gateDe = (p) => {
    if (p === 1) return cargado != null;
    if (p === 2 || p === 3) return gateRevisarResuelto();
    return true;
  };
  const motivoGate = (p) => {
    if (p === 1 && !cargado) return 'elegí un documento de la cola';
    if ((p === 2 || p === 3) && !gateRevisarResuelto()) {
      const gate = cargado?.emisor.gate;
      if (gate === 'plan') return p === 2 ? 'confirmá el plan de cuotas' : 'falta confirmar el plan (volvé a Revisar)';
      if (gate === 'vencimiento') return p === 2 ? 'confirmá el vencimiento' : 'falta confirmar el vencimiento (volvé a Revisar)';
      if (gate === 'monto') return p === 2 ? 'promové el monto desde totales' : 'falta el monto (volvé a Revisar)';
    }
    return null;
  };

  const irA = (n) => {
    if (n === paso || n < 1 || n > 4) return;
    if (n > paso) {
      for (let p = paso; p < n; p++) if (!gateDe(p)) return;
    }
    setPaso(n);
    setMaxPaso((m) => Math.max(m, n));
  };

  // Carga del documento elegido: PDF + posiciones + modelo por emisor.
  const cargarDocumento = async (doc, emisor) => {
    setCargando(true);
    setError(null);
    try {
      if (!cacheRef.current[doc.id]) {
        cacheRef.current[doc.id] = pdfjsLib.getDocument(doc.archivo).promise;
      }
      const [pdfDoc, res] = await Promise.all([cacheRef.current[doc.id], fetch(doc.posiciones)]);
      const posiciones = await res.json();
      const p1 = await pdfDoc.getPage(1);
      const vp1 = p1.getViewport({ scale: 1 });
      const pt = { ancho: vp1.width, alto: vp1.height };
      const textos = posiciones
        .filter((it) => it.itemType === 'Text' && it.pagina === 1)
        .map((it, idx) => ({
          ...it,
          idx,
          ancho: it.ancho > 0 ? it.ancho : estimarAncho(it.texto, it.fontSize),
          anchoEstimado: it.ancho === 0,
        }));
      const modelo = construirModelo(textos, emisor, pt.alto);
      // Degradación de coordenadas (PRD-05-08 §6.8): si una parte grande de
      // los ítems cae fuera de la página, el espacio de coordenadas no es
      // confiable para el resaltado (gas: 334/495). Los valores siguen siendo
      // correctos — lo que se degrada es la provenance visual.
      const fuera = textos.filter(
        (it) => it.x < 0 || it.y < 0 || it.x > pt.ancho || it.y > pt.alto,
      ).length;
      modelo.coordsDegradadas = fuera / textos.length > 0.2;
      modelo.pctFuera = Math.round((fuera / textos.length) * 100);
      setCargado({ doc, emisor, page: p1, paginaPt: pt, modelo, paginas: pdfDoc.numPages });
      setEstado(semillaEstado(emisor, modelo));
      setCreado(null);
      setMaxPaso(2);
      setPaso(2);
    } catch (e) {
      setError(String(e));
    } finally {
      setCargando(false);
    }
  };

  const cargarOtro = () => {
    setCargado(null);
    setEstado(null);
    setCreado(null);
    setDocId(null);
    setPaso(1);
    setMaxPaso(1);
  };

  if (error) return <div className="p-8 font-mono text-red-600">Error: {error}</div>;

  const labelAvanzar = { 1: 'Revisar →', 2: 'Depurar el registro →', 3: '✓ Crear el gasto' };

  return (
    <div className="flex h-screen flex-col bg-neutral-100 text-neutral-900">
      {/* Stepper */}
      <header className="flex items-center gap-1 border-b bg-white px-4 py-2">
        <span className="mr-3 text-sm font-semibold">Mesa de Ingesta</span>
        <span className="mr-4 text-xs text-neutral-400">prototipo EPIC-02</span>
        {PASOS.map(({ n, etiqueta }) => {
          const actual = n === paso;
          const visitado = n <= maxPaso && !actual;
          const habilitado =
            !actual && (n < paso || (n <= maxPaso && [...Array(n - paso)].every((_, i) => gateDe(paso + i))));
          return (
            <button
              key={n}
              disabled={!habilitado}
              onClick={() => irA(n)}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-sm ${
                actual
                  ? 'bg-amber-100 font-semibold text-amber-900'
                  : habilitado
                    ? 'text-neutral-600 hover:bg-neutral-100'
                    : 'cursor-not-allowed text-neutral-300'
              }`}
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-xs ${
                  actual ? 'bg-amber-500 text-white' : visitado ? 'bg-neutral-200' : 'bg-neutral-100'
                }`}
              >
                {n}
              </span>
              {etiqueta}
            </button>
          );
        })}
        <span className="ml-auto text-xs text-neutral-400">
          {cargado ? `${cargado.emisor.nombre} · simulado` : 'cola: 5 documentos del corpus'}
        </span>
      </header>

      {/* Paso activo */}
      <div className="min-h-0 flex-1">
        {paso === 1 && (
          <Paso1Soltar
            docId={docId}
            onSeleccionar={setDocId}
            onCargar={cargarDocumento}
            cargando={cargando}
          />
        )}
        {paso === 2 && cargado && estado && (
          <Paso2Revisar
            page={cargado.page}
            paginaPt={cargado.paginaPt}
            modelo={cargado.modelo}
            emisor={cargado.emisor}
            paginas={cargado.paginas}
            estado={estado}
            onConfirmarPlan={() => setEstado((e) => ({ ...e, planConfirmado: true }))}
            onConfirmarVencimiento={() => setEstado((e) => ({ ...e, vencimientoConfirmado: true }))}
            onPromoverMonto={(monto) => setEstado((e) => ({ ...e, montoPromovido: monto }))}
            onEditarCampo={(key, edit) =>
              setEstado((e) => ({ ...e, camposEditados: { ...e.camposEditados, [key]: edit } }))
            }
          />
        )}
        {paso === 3 && cargado && estado && (
          <Paso3Depurar
            estado={estado}
            modelo={cargado.modelo}
            emisor={cargado.emisor}
            onCambiar={(patch) => setEstado((e) => ({ ...e, ...patch }))}
            onVolverAlDocumento={() => irA(2)}
          />
        )}
        {paso === 4 && cargado && estado && (
          <Paso4Confirmar
            estado={estado}
            emisor={cargado.emisor}
            creado={creado}
            onCrear={() => setCreado({ id: 457 })}
            onDeshacer={() => setCreado('eliminado')}
            onCargarOtro={cargarOtro}
          />
        )}
      </div>

      {/* Footer del wizard (pasos 1-3; el 4 tiene su propio confirmar) */}
      {paso < 4 && (
        <footer className="flex items-center justify-between border-t bg-white px-4 py-2.5">
          <div>
            {paso > 1 && (
              <button
                className="rounded border bg-white px-3 py-1.5 text-sm hover:bg-neutral-50"
                onClick={() => irA(paso - 1)}
              >
                ← Volver
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            {motivoGate(paso) && (
              <span className="text-xs text-amber-700">ⓘ {motivoGate(paso)}</span>
            )}
            {paso === 1 ? (
              <span className="text-xs text-neutral-400">
                el avance es desde la tarjeta del documento elegido
              </span>
            ) : (
              <button
                disabled={!gateDe(paso)}
                onClick={() => irA(paso + 1)}
                className="rounded bg-amber-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:bg-neutral-300"
              >
                {labelAvanzar[paso]}
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
