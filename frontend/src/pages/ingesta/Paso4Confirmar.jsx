// pages/ingesta/Paso4Confirmar.jsx — Paso ⑤ Confirmar (EPIC-02 §2.6): el
// resumen y la escritura REAL. El confirm es una transacción en el servidor
// (Gasto + Documento + sello + AuditLog, idempotente por estado). El deshacer
// de 10s es un DELETE real del gasto recién creado — reversible; un asiento
// liquidado no lo sería.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import { confirmarImportacion } from './api-ingesta.js';
import { formatearImporte, importeLimpio, parseImporte } from './numeros.js';

const COUNTDOWN_S = 10;

export default function Paso4Confirmar({
  doc,
  estado,
  onCambiar,
  onCargarOtro,
  siguienteEnCola = false,
}) {
  const { sobre, modelo } = doc;
  const campos = estado.campos ?? {};
  const sug = estado.sugerencias;
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState(null);
  const [segundos, setSegundos] = useState(COUNTDOWN_S);
  const [toastVisible, setToastVisible] = useState(false);
  const timerRef = useRef(null);
  // El gasto (y a veces el proveedor) ya existen en el servidor desde el
  // confirm: sin invalidar, el tab Gastos y el reporte muestran la caché
  // vieja hasta 5 minutos (staleTime global) — el gasto "no aparece".
  const queryClient = useQueryClient();

  const plan = modelo.plan ?? [];
  const vencUnico = modelo.vencUnico;
  const totalPlan = plan.reduce((acc, c) => acc + parseImporte(c.monto), 0);
  const montoTexto = campos.monto
    ? formatearImporte(Number(campos.monto))
    : plan.length > 0
      ? formatearImporte(totalPlan)
      : vencUnico
        ? importeLimpio(vencUnico.monto)
        : '—';
  const vencTexto =
    plan.length > 0
      ? `${plan.length} cuotas (${plan.map((c) => c.fecha).join(', ')})`
      : vencUnico
        ? `vto ${vencUnico.fecha}`
        : 'sin vencimiento de pago';
  const nombreProveedor =
    sug?.proveedor.accion === 'ninguna'
      ? sug.proveedor.proveedor.razonSocial
      : (estado.proveedorNuevo?.razonSocial ?? '—');

  // Validación final del registro (el servidor re-valida todo igual).
  const faltantes = [
    !campos.monto && 'monto',
    !campos.fechaGasto && 'fecha',
    !campos.periodo && 'período',
    !campos.rubroId && 'rubro',
    !(sug?.proveedor.accion === 'ninguna' || estado.proveedorNuevo?.razonSocial) && 'proveedor',
  ].filter(Boolean);
  const creado = estado.gastoCreado;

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

  const confirmar = async () => {
    setEnviando(true);
    setError(null);
    try {
      const body = {
        concepto: campos.concepto,
        campos: {
          ...(sug?.proveedor.accion === 'ninguna'
            ? { proveedorId: sug.proveedor.proveedor.id }
            : {}),
          monto: campos.monto,
          fechaGasto: campos.fechaGasto,
          periodo: campos.periodo,
          rubroId: campos.rubroId,
          categoria: campos.categoria ?? 'A',
        },
        ...(sug?.proveedor.accion === 'crear' ? { proveedorNuevo: estado.proveedorNuevo } : {}),
        camposEditados: estado.camposEditados,
      };
      const data = await confirmarImportacion(doc.importacionId, body);
      // Mismo patrón que GastoFormDialog: `gastos.all` cubre lista, tab del
      // edificio y dashboard del reporte (comparten prefijo, ver query-keys).
      queryClient.invalidateQueries({ queryKey: queryKeys.gastos.all });
      if (sug?.proveedor.accion === 'crear') {
        queryClient.invalidateQueries({ queryKey: queryKeys.proveedores.all });
      }
      onCambiar({ gastoCreado: data.gasto });
    } catch (e) {
      setError(e.message);
    } finally {
      setEnviando(false);
    }
  };

  const deshacer = async () => {
    clearInterval(timerRef.current);
    try {
      // El deshacer es de la INGESTA (POST /api/ingesta/:id/deshacer): borra
      // el gasto Y reabre la importación a 'borrador' — re-confirmar funciona
      // (antes quedaba confirmada y el re-confirm moría en un 409).
      await api.post(`/api/ingesta/${doc.importacionId}/deshacer`);
      queryClient.invalidateQueries({ queryKey: queryKeys.gastos.all });
      onCambiar({ gastoCreado: 'eliminado' });
    } catch (e) {
      setError(e.message);
    }
  };

  // B10: ⌘↵ / Ctrl+↵ crea el gasto (el atajo global de la mesa frena en ⑤:
  // el estado del envío vive acá). Nunca mientras se tipea.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Enter' || (!e.metaKey && !e.ctrlKey)) return;
      if (e.target?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (creado || enviando || faltantes.length > 0) return;
      confirmar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="h-full overflow-auto bg-neutral-50">
      <div className="mx-auto max-w-2xl p-8">
        {creado && creado !== 'eliminado' ? (
          <div className="rounded-lg border border-green-300 bg-green-50 p-6">
            <h2 className="mb-2 text-base font-semibold text-green-900">
              ✓ Gasto creado
              {sug?.proveedor.accion === 'crear' && (
                <span className="block text-sm font-medium">+ 1 proveedor nuevo creado</span>
              )}
            </h2>
            <p className="text-sm text-green-800">
              {nombreProveedor} · {montoTexto} · {vencTexto} · categoría {campos.categoria ?? 'A'}
            </p>
            <p className="mt-1 text-xs text-green-700">
              Documento guardado y vinculado · auditoría sellada (subidoPor ≠ confirmadoPor en §5)
            </p>
            <div className="mt-4 flex gap-4">
              <Link
                to={`/edificios/${doc.edificioId}/gastos`}
                className="text-sm text-green-800 underline hover:text-green-950"
              >
                ver el gasto en el edificio
              </Link>
              {/* B7: con cola viva, "siguiente" va directo al próximo
                  documento listo sin pasar por la bandeja (§2.3). */}
              <button
                className="text-sm text-green-800 underline hover:text-green-950"
                onClick={() => onCargarOtro(true)}
              >
                {siguienteEnCola ? 'siguiente documento de la cola →' : 'cargar otro documento'}
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border bg-white p-6">
            <h2 className="mb-4 text-base font-semibold">Confirmar</h2>

            {creado === 'eliminado' && (
              <p className="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                Gasto eliminado (deshacer). Podés revisar y volver a confirmar.
              </p>
            )}

            <p className="text-sm text-neutral-500">Vas a crear:</p>
            <div className="mt-2 rounded border border-neutral-200 bg-neutral-50 p-4">
              <p className="text-lg font-semibold">
                GASTO{sug?.proveedor.accion === 'crear' ? ' + 1 proveedor nuevo' : ''}
              </p>
              <p className="mt-1 text-sm">
                {nombreProveedor} ·{' '}
                <span className="font-semibold tabular-nums">{montoTexto}</span> · {vencTexto}
              </p>
              <p className="text-sm text-neutral-600">
                {campos.concepto} · período {campos.periodo ?? '—'} ·{' '}
                {campos.categoria === 'B'
                  ? 'B — No común'
                  : campos.categoria === 'C'
                    ? 'C — Extraordinario'
                    : 'A — Común'}
              </p>
            </div>

            <p className="mt-4 text-xs text-neutral-500">
              ⓘ Documento subido desde {doc.archivo.name} · la auditoría sella quién subió y quién
              confirma
            </p>

            {faltantes.length > 0 && (
              <p className="mt-3 text-xs text-amber-700">
                ⓘ Falta para poder confirmar: {faltantes.join(', ')} (volvé a Depurar)
              </p>
            )}
            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={confirmar}
                disabled={enviando || faltantes.length > 0}
                className="rounded bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-neutral-300"
              >
                {enviando ? 'Creando…' : '✓ Crear el gasto'}
              </button>
              <button
                className="text-sm text-neutral-400 hover:text-neutral-600"
                onClick={() => onCargarOtro(false)}
              >
                cargar otro documento
              </button>
            </div>
          </div>
        )}
      </div>

      {toastVisible && creado && creado !== 'eliminado' && (
        <div className="fixed bottom-5 right-5 flex items-center gap-3 rounded-lg bg-neutral-900 px-4 py-3 text-sm text-white shadow-xl">
          <span>
            Gasto creado <span className="tabular-nums text-neutral-400">({segundos}s)</span>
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
