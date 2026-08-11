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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEdificioStore } from '@/stores/edificio.store';
import { useEdificios } from '@/hooks/useEdificios';
import Paso1Cola from './Paso1Cola.jsx';
import Paso2Revisar from './Paso2Revisar.jsx';
import Paso3Depurar from './Paso3Depurar.jsx';
import Paso4Confirmar from './Paso4Confirmar.jsx';
import { subirDocumento } from './api-ingesta.js';
import { parseImporte } from './numeros.js';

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
// Las posiciones se conservan de TODAS las páginas (cada ítem trae `pagina`):
// el visor pagina y el overlay filtra por la página en pantalla.
function modeloDesdeSobre(sobre) {
  const posiciones = (sobre.crudo.positions ?? []).map((it) => ({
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

// "3 de 8 ⌄" (EPIC-02 §2.3, B7): la cola del wizard arriba a la derecha,
// para saltar de un documento a otro sin volver al paso ①. Los ítems
// confirmados se muestran sellados; solo los 'listo' se pueden abrir.
function ColaNav({ cola, actualId, onElegir }) {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!abierto) return;
    const onClick = (e) => {
      if (!ref.current?.contains(e.target)) setAbierto(false);
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [abierto]);

  const indiceActual = cola.findIndex((it) => it.id === actualId);
  const etiquetaEstado = {
    subiendo: '…',
    duplicado: 'duplicado',
    error: 'error',
    confirmado: '✓',
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setAbierto((a) => !a)}
        aria-expanded={abierto}
        aria-label="Cola de documentos"
        className="flex items-center gap-1 rounded border bg-white px-2 py-1 text-xs text-neutral-700 hover:bg-neutral-50"
      >
        <span className="tabular-nums">
          {indiceActual >= 0 ? `${indiceActual + 1} de ${cola.length}` : `${cola.length} en cola`}
        </span>
        ⌄
      </button>
      {abierto && (
        <ul className="absolute right-0 z-20 mt-1 w-72 rounded-lg border bg-white py-1 shadow-lg">
          {cola.map((it, i) => {
            const activo = it.id === actualId;
            const clicable = it.estado === 'listo' && !activo;
            return (
              <li key={it.id}>
                <button
                  disabled={!clicable}
                  onClick={() => {
                    setAbierto(false);
                    onElegir(it);
                  }}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs ${
                    activo
                      ? 'bg-amber-50 font-medium text-amber-900'
                      : clicable
                        ? 'text-neutral-700 hover:bg-neutral-50'
                        : 'cursor-default text-neutral-400'
                  }`}
                >
                  <span className="w-5 shrink-0 tabular-nums text-neutral-400">{i + 1}.</span>
                  <span className="flex-1 truncate" title={it.archivo.name}>
                    {it.archivo.name}
                  </span>
                  <span className="shrink-0">{etiquetaEstado[it.estado] ?? ''}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function MesaDeIngestaPage() {
  const { edificioId, setEdificioId } = useEdificioStore();
  const { edificios } = useEdificios();
  const [paso, setPaso] = useState(1);
  const [maxPaso, setMaxPaso] = useState(1);
  // doc: { itemId, archivo, importacionId, sobre, pdfDoc, modelo, edificioId }
  const [doc, setDoc] = useState(null);
  const [estado, setEstado] = useState(null);
  const [cargandoDoc, setCargandoDoc] = useState(false);
  const [error, setError] = useState(null);

  // B7 (§2.1/§2.3): la cola ES DEL WIZARD. Cada archivo entra y se sube
  // apenas se suelta (paralelo real: se procesan mientras se revisa otro),
  // y la cola sobrevive a los pasos ②-⑤ — ocho facturas sin volver a una
  // lista vacía. El estado del wizard de cada documento se preserva por
  // itemId: cambiar de documento y volver no pierde lo ya revisado.
  const [cola, setCola] = useState([]); // [{id, archivo, estado, data?, error?}]
  const estadosRef = useRef(new Map()); // itemId → estado del wizard
  const secuenciaRef = useRef(0);

  const encolar = useCallback(
    async (archivos) => {
      for (const archivo of archivos) {
        const id = ++secuenciaRef.current;
        setCola((c) => [...c, { id, archivo, estado: 'subiendo' }]);
        try {
          const data = await subirDocumento(edificioId, archivo);
          setCola((c) =>
            c.map((it) =>
              it.id === id ? { ...it, estado: data.duplicado ? 'duplicado' : 'listo', data } : it,
            ),
          );
        } catch (e) {
          setCola((c) =>
            c.map((it) => (it.id === id ? { ...it, estado: 'error', error: e.message } : it)),
          );
        }
      }
    },
    [edificioId],
  );

  const forzar = async (item) => {
    setCola((c) => c.map((it) => (it.id === item.id ? { ...it, estado: 'subiendo' } : it)));
    try {
      const data = await subirDocumento(edificioId, item.archivo, { forzar: true });
      setCola((c) =>
        c.map((it) => (it.id === item.id ? { ...it, estado: 'listo', data } : it)),
      );
    } catch (e) {
      setCola((c) =>
        c.map((it) => (it.id === item.id ? { ...it, estado: 'error', error: e.message } : it)),
      );
    }
  };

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

  // Abrir un documento de la cola: se renderiza el archivo local con pdf.js
  // (el PDF nunca tuvo que volver a bajarse) y se RESTAURA el estado del
  // wizard si ya se había revisado. Las páginas se cargan on-demand en Paso2.
  // NO guarda el estado del doc saliente: eso lo decide el llamador.
  const abrirDocumento = async (item) => {
    setCargandoDoc(true);
    setError(null);
    try {
      const { archivo, data } = item;
      const { importacionId, sobre } = data;
      let pdfDoc = null;
      if (sobre.documento.formato === 'pdf') {
        pdfDoc = await pdfjsLib.getDocument({ data: await archivo.arrayBuffer() }).promise;
      }
      const modelo = modeloDesdeSobre(sobre);
      setDoc({ itemId: item.id, archivo, importacionId, sobre, pdfDoc, modelo, edificioId });
      setEstado(
        estadosRef.current.get(item.id) ?? {
          planConfirmado: false,
          vencimientoConfirmado: false,
          montoPromovido: null,
          camposEditados: {},
          campos: {},
          proveedorNuevo: null,
          gastoCreado: null,
        },
      );
      setMaxPaso((m) => Math.max(m, 2));
      setPaso(2);
    } catch (e) {
      setError(String(e?.message ?? e));
    } finally {
      setCargandoDoc(false);
    }
  };

  // Cambiar de documento dejando el actual en 'listo' (dropdown de la cola,
  // o "Revisar este documento" del paso 1): su estado del wizard se preserva.
  const cambiarADocumento = (item) => {
    if (doc && estado) estadosRef.current.set(doc.itemId, estado);
    setDoc(null);
    setEstado(null);
    abrirDocumento(item);
  };

  // El siguiente documento listo de la cola (distinto del abierto), si hay.
  const siguienteEnCola = cola.find((it) => it.estado === 'listo' && it.id !== doc?.itemId) ?? null;

  // Paso ⑤ → el siguiente de la cola directo (§2.3: "sin volver a una
  // lista"); si no quedan, a la bandeja de entrada. `confirmado` distingue
  // salir tras crear el gasto (se marca y no se preserva nada) de abandonar
  // la revisión (el doc queda 'listo' y su estado se preserva).
  const cargarOtro = (confirmado = false) => {
    const actual = doc;
    if (actual && confirmado) {
      setCola((c) =>
        c.map((it) => (it.id === actual.itemId ? { ...it, estado: 'confirmado' } : it)),
      );
      estadosRef.current.delete(actual.itemId);
    }
    if (siguienteEnCola) {
      if (!confirmado && actual && estado) estadosRef.current.set(actual.itemId, estado);
      setDoc(null);
      setEstado(null);
      abrirDocumento(siguienteEnCola);
      return;
    }
    setDoc(null);
    setEstado(null);
    setPaso(1);
    setMaxPaso(1);
  };

  // B10 (§2.3): atajos de teclado, el usuario diario los aprende.
  //   Enter         acepta el valor detectado (el gate pendiente de ②) y avanza
  //   ⌘↵ / Ctrl+↵   avanza de paso (respeta los gates); en ⑤ crea el gasto
  //   ← / →         anterior / siguiente documento de la cola
  // Nunca mientras se tipea o con foco en un botón (Enter ahí hace click nativo).
  useEffect(() => {
    const enInteractivo = (t) =>
      t?.closest?.('input, textarea, select, [contenteditable], button, a');
    const listos = cola.filter((it) => it.estado === 'listo');
    const onKey = (e) => {
      if (enInteractivo(e.target)) return;

      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        if ((paso === 2 || paso === 3) && gateDe(paso)) irA(paso + 1);
        return; // en ⑤ crea el gasto: lo maneja Paso4 (tiene el estado del envío)
      }

      if (e.key === 'Enter' && paso === 2 && estado && doc) {
        if (gate === 'plan' && !estado.planConfirmado) {
          setEstado((s) => ({ ...s, planConfirmado: true }));
        } else if (gate === 'vencimiento' && !estado.vencimientoConfirmado) {
          setEstado((s) => ({ ...s, vencimientoConfirmado: true }));
        } else if (gate === 'monto' && estado.montoPromovido == null && doc.modelo.total) {
          setEstado((s) => ({ ...s, montoPromovido: parseImporte(doc.modelo.total.valor) }));
        } else if (gateDe(2)) {
          irA(3); // aceptado: avanza
        }
        return;
      }

      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && paso > 1 && doc) {
        const idx = listos.findIndex((it) => it.id === doc.itemId);
        const destino = e.key === 'ArrowRight' ? listos[idx + 1] : listos[idx - 1];
        if (destino) {
          e.preventDefault();
          cambiarADocumento(destino);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso, estado, gate, doc, cola, maxPaso]);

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
        <span className="ml-auto flex items-center gap-2 text-xs text-neutral-400">
          {/* B7: la cola arriba a la derecha (§2.3: "3 de 8 ⌄"), para cambiar
              de documento sin volver a la lista. */}
          {paso > 1 && cola.length > 0 && (
            <ColaNav
              cola={cola}
              actualId={doc?.itemId ?? null}
              onElegir={cambiarADocumento}
            />
          )}
          {doc ? doc.sobre.tipologia.emisor?.nombre ?? 'emisor no reconocido' : 'cola de ingesta'}
        </span>
      </header>

      <div className="min-h-0 flex-1">
        {paso === 1 && (
          <Paso1Cola
            cola={cola}
            onEncolar={encolar}
            onForzar={forzar}
            onElegir={cambiarADocumento}
            cargandoDoc={cargandoDoc}
          />
        )}
        {paso === 2 && doc && estado && (
          <Paso2Revisar
            pdfDoc={doc.pdfDoc}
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
            siguienteEnCola={siguienteEnCola != null}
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
            {/* B10: los atajos a la vista, el usuario diario los aprende (§2.3) */}
            <span className="hidden text-[11px] text-neutral-400 md:inline">
              Enter acepta y avanza · ⌘↵ siguiente paso · ←→ documentos
            </span>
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
