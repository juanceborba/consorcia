// pages/ingesta/MesaDeIngestaPage.jsx — La Mesa de Ingesta real (S5-B, EPIC-02).
// Mismo wizard de 4 pasos que el prototipo, pero todo el estado viene de la
// API de S5-A: el upload procesa en el servidor (docproc) y devuelve el sobre
// normalizado (§10.1); Depurar consume los resolvers reales (porCuit +
// historial); Confirmar escribe el gasto en una transacción.
//
// Flujo de datos:
//   File local → pdf.js (render) + POST upload → sobre (posiciones, áreas,
//   plan, verificaciones) → modelo para Paso2 (ítems rehidratados por idx)
//   GET /:id/sugerencias → proveedor (acción) + rubro (historial)
//   POST /:id/confirmar → gasto real (+ deshacer = DELETE del gasto)
import { useMemo, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEdificioStore } from '@/stores/edificio.store';
import { useEdificios } from '@/hooks/useEdificios';
import Paso1Cola from './Paso1Cola.jsx';
import Paso2Revisar from './Paso2Revisar.jsx';
import Paso3Depurar from './Paso3Depurar.jsx';
import Paso4Confirmar from './Paso4Confirmar.jsx';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const PASOS = [
  { n: 1, etiqueta: 'Soltar' },
  { n: 2, etiqueta: 'Revisar' },
  { n: 3, etiqueta: 'Depurar' },
  { n: 4, etiqueta: 'Confirmar' },
];

// Ancho estimado para ítems con width=0 (PRD-05-08 §6.8: bug de pdf-inspector
// con algunas fuentes). El origen y el alto vienen exactos del sobre.
function estimarAncho(texto, fontSize) {
  const canvas = estimarAncho._canvas || (estimarAncho._canvas = document.createElement('canvas'));
  const ctx = canvas.getContext('2d');
  ctx.font = `${fontSize}px sans-serif`;
  return ctx.measureText(texto).width;
}

// sobre (§10.1) → modelo para Paso2: ítems rehidratados por idx desde
// crudo.positions, áreas con sus bandas, plan/vencUnico/total/verificación.
// Tipología nueva (§10.2): sin áreas por anclas — los hallazgos de los
// finders se presentan como áreas virtuales para que la mesa los confirme.
function modeloDesdeSobre(sobre) {
  const posiciones = (sobre.crudo.positions ?? [])
    .filter((it) => it.pagina === 1)
    .map((it) => ({
      ...it,
      ancho: it.ancho > 0 ? it.ancho : estimarAncho(it.texto, it.fontSize),
    }));
  const porIdx = new Map(posiciones.map((it) => [it.idx, it]));
  const estructura = sobre.estructura ?? {};
  const areas = (estructura.areas ?? []).map((a) => ({
    ...a,
    items: (a.campos ?? [])
      .map((c) => porIdx.get(c.provenance?.idx))
      .filter(Boolean),
  }));

  // En AFIP estándar el vencimiento y el total NO comparten fila: el monto
  // del par se completa con el total del comprobante para mostrar la unidad.
  const vencUnico = estructura.vencimientoUnico
    ? {
        ...estructura.vencimientoUnico,
        monto: estructura.vencimientoUnico.monto ?? estructura.total?.valor ?? null,
      }
    : null;

  if (areas.length === 0) {
    if (vencUnico) {
      areas.push({ id: 'vencimientos', etiqueta: 'Vencimiento', virtual: true, bandas: [], items: [] });
    }
    if (!vencUnico && estructura.total) {
      areas.push({ id: 'totales', etiqueta: 'Totales', virtual: true, bandas: [], items: [] });
    }
  }

  return {
    posiciones,
    areas,
    sinClasificar: [],
    paresDet: estructura.pares ?? [],
    plan: estructura.plan ?? null,
    vencUnico,
    total: estructura.total ?? null,
    verificacionPlan:
      (estructura.verificaciones ?? []).find((v) => v.regla === 'plan=total') ?? null,
    coordsDegradadas: sobre.documento.degradacion?.tipo === 'coordenadas',
    pctFuera: sobre.documento.degradacion?.pctFuera ?? null,
  };
}

// El gate del paso Revisar se deriva de lo que el sobre pudo extraer:
// plan → confirmar el plan · vencimiento único → confirmarlo · solo total →
// promover el monto · nada → el monto se carga a mano en Depurar (§8).
function gateDeSobre(sobre) {
  if (sobre.estructura?.plan?.length) return 'plan';
  if (sobre.estructura?.vencimientoUnico) return 'vencimiento';
  if (sobre.estructura?.total) return 'monto';
  return 'manual';
}

export default function MesaDeIngestaPage() {
  const { edificioId, setEdificioId } = useEdificioStore();
  const { edificios } = useEdificios();
  const [paso, setPaso] = useState(1);
  const [maxPaso, setMaxPaso] = useState(1);
  // doc: { archivo, importacionId, sobre, paginaPt, pdfPage, pdfDoc }
  const [doc, setDoc] = useState(null);
  const [estado, setEstado] = useState(null);
  const [cargandoDoc, setCargandoDoc] = useState(false);
  const [error, setError] = useState(null);

  const gate = doc ? gateDeSobre(doc.sobre) : null;

  const gateResuelto = () => {
    if (!estado) return false;
    if (gate === 'plan') return estado.planConfirmado;
    if (gate === 'vencimiento') return estado.vencimientoConfirmado;
    if (gate === 'monto') return estado.montoPromovido != null;
    return true; // 'manual': nada que confirmar en Revisar
  };
  const motivoGate = (p) => {
    if (p === 1 && !doc) return 'elegí un documento procesado de la cola';
    if ((p === 2 || p === 3) && !gateResuelto()) {
      if (gate === 'plan') return 'confirmá el plan de cuotas';
      if (gate === 'vencimiento') return 'confirmá el vencimiento';
      if (gate === 'monto') return 'promové el monto desde totales';
    }
    return null;
  };
  const gateDe = (p) => {
    if (p === 1) return doc != null;
    if (p === 2 || p === 3) return gateResuelto();
    return true;
  };

  const irA = (n) => {
    if (n === paso || n < 1 || n > 4) return;
    if (n > paso) {
      for (let p = paso; p < n; p++) if (!gateDe(p)) return;
    }
    setPaso(n);
    setMaxPaso((m) => Math.max(m, n));
  };

  // La cola (Paso1) avisa que un documento quedó procesado: se renderiza el
  // archivo local con pdf.js (el PDF nunca tuvo que volver a bajarse).
  const onDocumentoListo = async ({ archivo, importacionId, sobre }) => {
    setCargandoDoc(true);
    setError(null);
    try {
      let pdfPage = null;
      let paginaPt = null;
      let pdfDoc = null;
      if (sobre.documento.formato === 'pdf') {
        pdfDoc = await pdfjsLib.getDocument({ data: await archivo.arrayBuffer() }).promise;
        pdfPage = await pdfDoc.getPage(1);
        const vp = pdfPage.getViewport({ scale: 1 });
        paginaPt = { ancho: vp.width, alto: vp.height };
      }
      const modelo = modeloDesdeSobre(sobre);
      setDoc({ archivo, importacionId, sobre, pdfDoc, pdfPage, paginaPt, modelo, edificioId });
      setEstado({
        planConfirmado: false,
        vencimientoConfirmado: false,
        montoPromovido: null,
        camposEditados: {},
        campos: {},
        proveedorNuevo: null,
        gastoCreado: null,
      });
      setMaxPaso(2);
      setPaso(2);
    } catch (e) {
      setError(String(e?.message ?? e));
    } finally {
      setCargandoDoc(false);
    }
  };

  const cargarOtro = () => {
    setDoc(null);
    setEstado(null);
    setPaso(1);
    setMaxPaso(1);
  };

  if (!edificioId) {
    return (
      <div className="flex h-screen items-center justify-center bg-neutral-100">
        <div className="w-full max-w-md rounded-lg border bg-white p-6">
          <h1 className="mb-1 text-base font-semibold">Mesa de Ingesta</h1>
          <p className="mb-4 text-sm text-neutral-500">¿A qué edificio entran los documentos?</p>
          <div className="space-y-2">
            {edificios.map((e) => (
              <button
                key={e.id}
                onClick={() => setEdificioId(e.id)}
                className="w-full rounded border border-neutral-200 px-3 py-2 text-left text-sm hover:border-amber-400 hover:bg-amber-50"
              >
                {e.nombre}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) return <div className="p-8 font-mono text-red-600">Error: {error}</div>;

  const labelAvanzar = { 2: 'Depurar el registro →', 3: '✓ Crear el gasto' };

  return (
    <div className="flex h-screen flex-col bg-neutral-100 text-neutral-900">
      <header className="flex items-center gap-1 border-b bg-white px-4 py-2">
        <span className="mr-3 text-sm font-semibold">Mesa de Ingesta</span>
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
          {doc ? doc.sobre.tipologia.emisor?.nombre ?? 'emisor no reconocido' : 'cola de ingesta'}
        </span>
      </header>

      <div className="min-h-0 flex-1">
        {paso === 1 && (
          <Paso1Cola
            edificioId={edificioId}
            onDocumentoListo={onDocumentoListo}
            cargandoDoc={cargandoDoc}
          />
        )}
        {paso === 2 && doc && estado && (
          <Paso2Revisar
            page={doc.pdfPage}
            paginaPt={doc.paginaPt}
            archivo={doc.archivo}
            formato={doc.sobre.documento.formato}
            modelo={doc.modelo}
            emisor={{
              nombre: doc.sobre.tipologia.emisor?.nombre ?? 'Emisor no reconocido',
              notaVencimiento: doc.sobre.tipologia.emisor?.notaVencimiento ?? null,
              gate,
            }}
            paginas={doc.pdfDoc?.numPages ?? 1}
            estado={estado}
            onConfirmarPlan={() => setEstado((e) => ({ ...e, planConfirmado: true }))}
            onConfirmarVencimiento={() => setEstado((e) => ({ ...e, vencimientoConfirmado: true }))}
            onPromoverMonto={(monto) => setEstado((e) => ({ ...e, montoPromovido: monto }))}
            onEditarCampo={(key, edit) =>
              setEstado((e) => ({ ...e, camposEditados: { ...e.camposEditados, [key]: edit } }))
            }
          />
        )}
        {paso === 3 && doc && estado && (
          <Paso3Depurar
            doc={doc}
            estado={estado}
            onCambiar={(patch) => setEstado((e) => ({ ...e, ...patch }))}
            onVolverAlDocumento={() => irA(2)}
          />
        )}
        {paso === 4 && doc && estado && (
          <Paso4Confirmar
            doc={doc}
            estado={estado}
            onCambiar={(patch) => setEstado((e) => ({ ...e, ...patch }))}
            onCargarOtro={cargarOtro}
          />
        )}
      </div>

      {paso < 4 && paso > 1 && (
        <footer className="flex items-center justify-between border-t bg-white px-4 py-2.5">
          <div>
            <button
              className="rounded border bg-white px-3 py-1.5 text-sm hover:bg-neutral-50"
              onClick={() => irA(paso - 1)}
            >
              ← Volver
            </button>
          </div>
          <div className="flex items-center gap-3">
            {motivoGate(paso) && (
              <span className="text-xs text-amber-700">ⓘ {motivoGate(paso)}</span>
            )}
            <button
              disabled={!gateDe(paso)}
              onClick={() => irA(paso + 1)}
              className="rounded bg-amber-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:bg-neutral-300"
            >
              {labelAvanzar[paso]}
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
