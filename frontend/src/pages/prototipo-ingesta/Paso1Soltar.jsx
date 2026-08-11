// Paso ① Soltar (EPIC-02 §2.1/§2.2): la cola de documentos. Iteración 5:
// multi-documento — 5 comprobantes reales del corpus, cada uno con detección
// de emisor por keywords (simula `detecta` del registry) y chip de destino.
// El usuario elige UNO y continúa por el stepper; el resto queda en cola.
import { useEffect, useState } from 'react';
import { DOCUMENTOS } from './documentos.js';
import { detectarEmisor, DESTINOS } from './registry.js';

async function sha256Corto(url) {
  const buf = await fetch(url).then((r) => r.arrayBuffer());
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

export default function Paso1Soltar({ docId, onSeleccionar, onCargar, cargando }) {
  const [detecciones, setDetecciones] = useState({}); // docId → { emisor, paginas }
  const [hash, setHash] = useState(null);

  // Detección de emisor por documento (sobre las posiciones pre-extraídas).
  useEffect(() => {
    let vivo = true;
    (async () => {
      const out = {};
      for (const doc of DOCUMENTOS) {
        try {
          const items = await fetch(doc.posiciones).then((r) => r.json());
          out[doc.id] = {
            emisor: detectarEmisor(items),
            paginas: Math.max(...items.map((it) => it.pagina)),
          };
        } catch {
          out[doc.id] = { emisor: null, paginas: null };
        }
      }
      if (vivo) setDetecciones(out);
    })();
    return () => {
      vivo = false;
    };
  }, []);

  // Hash del documento seleccionado (gate de duplicados, §2.1).
  useEffect(() => {
    setHash(null);
    if (!docId) return;
    const doc = DOCUMENTOS.find((d) => d.id === docId);
    let vivo = true;
    sha256Corto(doc.archivo).then((h) => vivo && setHash(h));
    return () => {
      vivo = false;
    };
  }, [docId]);

  return (
    <div className="h-full overflow-auto bg-neutral-50">
      <div className="mx-auto max-w-3xl p-8">
        {/* Drop zone (decorativa en el prototipo: la cola ya está cargada) */}
        <div className="mb-6 rounded-lg border-2 border-dashed border-neutral-300 bg-white p-8 text-center">
          <p className="text-sm text-neutral-600">
            Soltá archivos acá, pegá del portapapeles o usá la cámara
          </p>
          <p className="mt-1 text-xs text-neutral-400">
            simulado: la cola ya tiene los 5 comprobantes del corpus
          </p>
        </div>

        <h2 className="mb-3 text-sm font-semibold text-neutral-700">
          Cola de ingesta · {DOCUMENTOS.length} documentos
        </h2>

        <div className="space-y-2">
          {DOCUMENTOS.map((doc) => {
            const det = detecciones[doc.id];
            const seleccionado = docId === doc.id;
            const destino = det?.emisor ? DESTINOS[det.emisor.destino] : null;
            return (
              <div
                key={doc.id}
                onClick={() => onSeleccionar(doc.id)}
                className={`cursor-pointer rounded-lg border bg-white p-4 transition ${
                  seleccionado
                    ? 'border-amber-500 ring-1 ring-amber-500'
                    : 'border-neutral-200 hover:border-neutral-300'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                      seleccionado ? 'border-amber-500 bg-amber-500' : 'border-neutral-300'
                    }`}
                  >
                    {seleccionado && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                  </span>
                  <div className="flex-1">
                    <p className="text-sm font-medium">{doc.nombre}</p>
                    <p className="text-xs text-neutral-500">
                      PDF · texto nativo{det?.paginas ? ` · ${det.paginas} pág.` : ''}
                      {seleccionado && hash && (
                        <>
                          {' · sha256 '}<code>{hash}…</code>
                          {' · sin duplicados en este edificio'}
                        </>
                      )}
                    </p>
                  </div>
                  {det?.emisor ? (
                    <span className="rounded bg-neutral-100 px-2 py-1 text-xs text-neutral-700">
                      {det.emisor.nombre} · {destino?.etiqueta} → crea {destino?.crea}
                    </span>
                  ) : (
                    <span className="rounded bg-amber-100 px-2 py-1 text-xs text-amber-800">
                      {det ? 'emisor no reconocido' : 'detectando…'}
                    </span>
                  )}
                </div>
                {seleccionado && det?.emisor && (
                  <div className="mt-3 flex justify-end border-t border-neutral-100 pt-3">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onCargar(doc, det.emisor);
                      }}
                      disabled={cargando}
                      className="rounded bg-amber-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-50"
                    >
                      {cargando ? 'Cargando…' : 'Revisar este documento →'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
