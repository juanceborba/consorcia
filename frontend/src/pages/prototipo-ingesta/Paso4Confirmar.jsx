// Paso ⑤ Confirmar (EPIC-02 §2.6): resumen de lo que se va a crear, botón
// que dice el efecto, y confirmación con deshacer (toast con countdown de
// 10s). Todo simulado: no hay backend.
import { useEffect, useRef, useState } from 'react';
import { parseImporte, formatearImporte } from './pares.js';

const COUNTDOWN_S = 10;

export default function Paso4Confirmar({ estado, emisor, creado, onCrear, onDeshacer, onCargarOtro }) {
  const [segundos, setSegundos] = useState(COUNTDOWN_S);
  const [toastVisible, setToastVisible] = useState(false);
  const timerRef = useRef(null);

  // Resumen genérico: plan de cuotas, vencimiento único o monto promovido.
  const plan = estado.planVencimientos ?? [];
  const vencUnico = estado.vencimientoUnico;
  const totalPlan = plan.reduce((acc, c) => acc + parseImporte(c.monto), 0);
  const monto =
    plan.length > 0
      ? formatearImporte(totalPlan)
      : vencUnico
        ? vencUnico.monto.replace(/\*+/g, '')
        : formatearImporte(estado.montoPromovido ?? 0);
  const vencTexto =
    plan.length > 0
      ? `${plan.length} cuotas (${plan.map((c) => c.fecha).join(', ')})`
      : vencUnico
        ? `vto ${vencUnico.fecha}`
        : 'sin vencimiento de pago';
  const titulo = `GASTO${emisor.proveedorAccion === 'crear' ? ' + 1 proveedor nuevo' : ''}`;
  const resumen = `${emisor.nombre} · ${monto} · ${vencTexto}`;

  // Countdown del toast de deshacer: arranca cuando se crea, muere solo.
  useEffect(() => {
    if (creado && creado !== 'eliminado') {
      setSegundos(COUNTDOWN_S);
      setToastVisible(true);
      timerRef.current = setInterval(() => {
        setSegundos((s) => {
          if (s <= 1) {
            clearInterval(timerRef.current);
            setToastVisible(false);
            return 0;
          }
          return s - 1;
        });
      }, 1000);
      return () => clearInterval(timerRef.current);
    }
    setToastVisible(false);
  }, [creado]);

  const deshacer = () => {
    clearInterval(timerRef.current);
    onDeshacer();
  };

  return (
    <div className="h-full overflow-auto bg-neutral-50">
      <div className="mx-auto max-w-2xl p-8">
        {creado && creado !== 'eliminado' ? (
          /* Estado creado */
          <div className="rounded-lg border border-green-300 bg-green-50 p-6">
            <h2 className="mb-2 text-base font-semibold text-green-900">
              ✓ Gasto #{creado.id} creado
              {emisor.proveedorAccion === 'crear' && (
                <span className="block text-sm font-medium">+ 1 proveedor nuevo creado</span>
              )}
            </h2>
            <p className="text-sm text-green-800">
              {resumen} · {estado.rubro ?? 'sin rubro'} · categoría {estado.categoria}
            </p>
            <p className="mt-1 text-xs text-green-700">
              Documento guardado y vinculado · auditoría sellada (simulado)
            </p>
            <button
              className="mt-4 text-sm text-green-800 underline hover:text-green-950"
              onClick={onCargarOtro}
            >
              cargar otro documento
            </button>
          </div>
        ) : (
          /* Resumen pre-confirmar (o post-deshacer) */
          <div className="rounded-lg border bg-white p-6">
            <h2 className="mb-4 text-base font-semibold">Confirmar</h2>

            {creado === 'eliminado' && (
              <p className="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                Gasto #457 eliminado (deshacer). Podés revisar y volver a confirmar.
              </p>
            )}

            <p className="text-sm text-neutral-500">Vas a crear:</p>
            <div className="mt-2 rounded border border-neutral-200 bg-neutral-50 p-4">
              <p className="text-lg font-semibold">{titulo}</p>
              <p className="mt-1 text-sm">{resumen}</p>
              <p className="text-sm text-neutral-600">
                {estado.rubro ?? 'sin rubro'} ·{' '}
                {estado.categoria === 'A' ? 'A — Común' : estado.categoria === 'B' ? 'B — No común' : 'C — Extraordinario'}
                {estado.cuotas > 1 ? ` · ${estado.cuotas} cuotas` : ''}
              </p>
            </div>

            <p className="mt-4 text-xs text-neutral-500">
              ⓘ Subido por Ana Gómez · hoy · desde archivo
            </p>

            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={onCrear}
                className="rounded bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700"
              >
                ✓ Crear {emisor.proveedorAccion === 'crear' ? 'el gasto + el proveedor' : 'el gasto'}
              </button>
              <button
                className="text-sm text-neutral-400 hover:text-neutral-600"
                onClick={onCargarOtro}
              >
                cargar otro documento
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Toast de deshacer (§2.6): 10 segundos, un DELETE inmediato es reversible */}
      {toastVisible && creado && creado !== 'eliminado' && (
        <div className="fixed bottom-5 right-5 flex items-center gap-3 rounded-lg bg-neutral-900 px-4 py-3 text-sm text-white shadow-xl">
          <span>
            Gasto #{creado.id} creado{' '}
            <span className="tabular-nums text-neutral-400">({segundos}s)</span>
          </span>
          <button
            onClick={deshacer}
            className="rounded bg-white/15 px-2.5 py-1 font-medium hover:bg-white/25"
          >
            Deshacer
          </button>
        </div>
      )}
    </div>
  );
}
