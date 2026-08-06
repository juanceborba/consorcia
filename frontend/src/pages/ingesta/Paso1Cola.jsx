// pages/ingesta/Paso1Cola.jsx — Paso ① Soltar (EPIC-02 §2.1): drop zone real.
// Cada archivo se sube apenas entra (drag-drop, selector o portapapeles) y el
// servidor lo procesa síncrono: la tarjeta muestra el resultado apenas vuelve.
// El duplicado se avisa en la tarjeta (§4 gate 1) con "cargar igual" como
// escape explícito. El usuario elige UNO y sigue por el stepper.
//
// B7: la cola ES DEL WIZARD (vive en MesaDeIngestaPage) — este paso es solo
// la vista de entrada. Así la cola sobrevive a los pasos ②-⑤: se procesan
// ocho facturas sin volver a una lista vacía (EPIC-02 §2.3).
import { useEffect, useRef, useState } from 'react';

export const ETIQUETA_ESTADO = {
  subiendo: 'procesando…',
  listo: null,
  duplicado: 'ya cargado',
  error: 'error',
  confirmado: '✓ confirmado',
};

export default function Paso1Cola({ cola, onEncolar, onForzar, onElegir, cargandoDoc }) {
  const [arrastrando, setArrastrando] = useState(false);
  const inputRef = useRef(null);

  // Pegar del portapapeles (§2.1: el screenshot del comprobante de transferencia)
  useEffect(() => {
    const onPaste = (e) => {
      const archivos = [...(e.clipboardData?.files ?? [])];
      if (archivos.length > 0) onEncolar(archivos);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onEncolar]);

  return (
    <div className="h-full overflow-auto bg-neutral-50">
      <div className="mx-auto max-w-3xl p-8">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setArrastrando(true);
          }}
          onDragLeave={() => setArrastrando(false)}
          onDrop={(e) => {
            e.preventDefault();
            setArrastrando(false);
            onEncolar([...e.dataTransfer.files]);
          }}
          onClick={() => inputRef.current?.click()}
          className={`mb-6 cursor-pointer rounded-lg border-2 border-dashed bg-white p-8 text-center transition ${
            arrastrando ? 'border-amber-500 bg-amber-50' : 'border-neutral-300'
          }`}
        >
          <p className="text-sm text-neutral-600">
            Soltá archivos acá, pegá del portapapeles o hacé click para elegirlos
          </p>
          <p className="mt-1 text-xs text-neutral-400">
            PDF y office se procesan solos · las imágenes quedan para carga manual
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              onEncolar([...e.target.files]);
              e.target.value = '';
            }}
          />
        </div>

        {cola.length > 0 && (
          <>
            <h2 className="mb-3 text-sm font-semibold text-neutral-700">
              Cola de ingesta · {cola.length} {cola.length === 1 ? 'documento' : 'documentos'}
            </h2>
            <div className="space-y-2">
              {cola.map((item) => {
                const sobre = item.data?.sobre;
                return (
                  <div key={item.id} className="rounded-lg border border-neutral-200 bg-white p-4">
                    <div className="flex items-center gap-3">
                      <div className="flex-1">
                        <p className="text-sm font-medium">{item.archivo.name}</p>
                        <p className="text-xs text-neutral-500">
                          {sobre
                            ? `${sobre.documento.formato ?? 'formato desconocido'} · ${sobre.status}`
                            : ETIQUETA_ESTADO[item.estado]}
                          {sobre?.reviewReason ? ` — ${sobre.reviewReason}` : ''}
                          {item.error ? ` — ${item.error}` : ''}
                        </p>
                      </div>
                      {item.estado === 'confirmado' && (
                        <span className="rounded bg-green-100 px-2 py-1 text-xs text-green-800">
                          ✓ confirmado
                        </span>
                      )}
                      {sobre?.tipologia.emisor && item.estado !== 'confirmado' && (
                        <span className="rounded bg-neutral-100 px-2 py-1 text-xs text-neutral-700">
                          {sobre.tipologia.emisor.nombre}
                        </span>
                      )}
                      {sobre?.tipologia.esNueva &&
                        sobre.status !== 'unsupported_format' &&
                        item.estado !== 'confirmado' && (
                          <span className="rounded bg-amber-100 px-2 py-1 text-xs text-amber-800">
                            tipo nuevo
                          </span>
                        )}
                    </div>
                    {item.estado === 'listo' && (
                      <div className="mt-3 flex justify-end border-t border-neutral-100 pt-3">
                        <button
                          onClick={() => onElegir(item)}
                          disabled={cargandoDoc}
                          className="rounded bg-amber-500 px-4 py-1.5 text-sm font-medium text-white hover:bg-amber-600 disabled:opacity-50"
                        >
                          {cargandoDoc ? 'Cargando…' : 'Revisar este documento →'}
                        </button>
                      </div>
                    )}
                    {item.estado === 'duplicado' && (
                      <div className="mt-3 flex items-center justify-between border-t border-neutral-100 pt-3">
                        <p className="text-xs text-amber-700">{item.data.mensaje}</p>
                        <button
                          onClick={() => onForzar(item)}
                          className="rounded border border-amber-400 px-3 py-1 text-xs text-amber-800 hover:bg-amber-50"
                        >
                          Cargarlo igual
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
