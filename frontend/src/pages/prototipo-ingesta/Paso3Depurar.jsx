// Paso ④ Depurar (EPIC-02 §2.4): el registro — solo lo que va a persistir.
// Iteración 5: por emisor. El proveedor muestra su acción dinámica (§3.6):
// "ya existe" o "crear con datos del documento" (AFIP). El vencimiento es un
// plan de cuotas, un vencimiento único o no existe (AFIP: solo CAE).
import { parseImporte, formatearImporte } from './pares.js';

// "$*65.153,10" → "$65.153,10" (el emisor enmascara con '*').
export function importeLimpio(importe) {
  return importe?.replace(/\*+/g, '') ?? '';
}

const RUBROS = ['Luz y fuerza motriz', 'Agua y cloacas', 'Gas', 'Telefonía e internet', 'Limpieza', 'Eventos y catering'];
const SUBRUBROS = ['Energía eléctrica', 'Alumbrado público', 'Agua fría', 'Gas natural', 'Internet y telefonía'];
const CATEGORIAS = [
  { id: 'A', etiqueta: 'A — Común' },
  { id: 'B', etiqueta: 'B — No común' },
  { id: 'C', etiqueta: 'C — Extraordinario' },
];

function Fila({ label, children, marca = '✓', marcaClass = 'text-green-600' }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-neutral-100 py-2">
      <span className="w-28 shrink-0 text-sm text-neutral-500">{label}</span>
      <div className="flex-1 text-sm">{children}</div>
      <span className={`shrink-0 ${marcaClass}`}>{marca}</span>
    </div>
  );
}

export default function Paso3Depurar({ estado, modelo, emisor, onCambiar, onVolverAlDocumento }) {
  const plan = estado.planVencimientos ?? [];
  const vencUnico = estado.vencimientoUnico;
  const totalPlan = plan.reduce((acc, c) => acc + parseImporte(c.monto), 0);
  const monto =
    plan.length > 0
      ? formatearImporte(totalPlan)
      : vencUnico
        ? importeLimpio(vencUnico.monto)
        : estado.montoPromovido != null
          ? formatearImporte(estado.montoPromovido)
          : '—';
  const paresDetalle = modelo?.paresDet.length ?? 0;

  return (
    <div className="h-full overflow-auto bg-neutral-50">
      <div className="mx-auto max-w-2xl p-8">
        <button
          className="mb-4 text-sm text-neutral-500 hover:text-neutral-800"
          onClick={onVolverAlDocumento}
        >
          ← Volver al documento
        </button>

        <div className="rounded-lg border bg-white p-6">
          <h2 className="mb-4 text-base font-semibold">
            REGISTRO: GASTO
            <span className="ml-2 text-xs font-normal text-neutral-400">
              solo lo que va a persistir (§3.5)
            </span>
          </h2>

          <Fila label="Proveedor" marca={emisor.proveedorAccion === 'crear' ? '▲' : '✓'} marcaClass={emisor.proveedorAccion === 'crear' ? 'text-amber-600' : 'text-green-600'}>
            <span className="font-medium">
              {emisor.nombre} · CUIT {modelo?.proveedorExtraido?.cuit?.valor ?? emisor.cuit}
            </span>
            {emisor.proveedorAccion === 'crear' ? (
              <>
                <span className="block text-xs text-amber-700">
                  acción: crear proveedor con los datos del documento
                </span>
                {modelo?.proveedorExtraido && (
                  <span className="block text-xs text-neutral-500">
                    extraído por label-valor (§3.6):{' '}
                    {[
                      modelo.proveedorExtraido.condicionIva?.valor,
                      modelo.proveedorExtraido.ingBrutos && `IIBB ${modelo.proveedorExtraido.ingBrutos.valor}`,
                      modelo.proveedorExtraido.telefono?.valor,
                      modelo.proveedorExtraido.email?.valor,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </>
            ) : (
              <span className="block text-xs text-neutral-500">acción: ninguna (ya existe)</span>
            )}
          </Fila>
          <Fila label="Comprobante">{emisor.comprobanteResumen}</Fila>
          <Fila label="Período" marca={emisor.periodoResumen.includes('definir') ? '▲' : '✓'} marcaClass={emisor.periodoResumen.includes('definir') ? 'text-amber-600' : 'text-green-600'}>
            {emisor.periodoResumen}
          </Fila>
          <Fila label="Vencimiento">
            {plan.length > 0 ? (
              <>
                <span className="font-medium">Plan de pagos: {plan.length} cuotas</span>
                <span className="ml-2 text-xs text-neutral-400">← confirmado en Revisar</span>
                <span className="block text-xs text-neutral-500">
                  {plan.map((c) => `${c.fecha} ${importeLimpio(c.monto)}`).join(' · ')}
                </span>
                {plan.some((c) => c.fechaRecargo) && (
                  <span className="block text-xs text-neutral-400">
                    con recargo:{' '}
                    {plan.map((c) => `${c.fechaRecargo} ${importeLimpio(c.montoRecargo)}`).join(' · ')}
                  </span>
                )}
              </>
            ) : vencUnico ? (
              <>
                <span className="font-medium">{vencUnico.fecha}</span>
                <span className="ml-2 text-xs text-neutral-400">← confirmado en Revisar</span>
              </>
            ) : (
              <span className="text-neutral-500">
                Sin vencimiento de pago en el comprobante (solo venc. del CAE) — se registra con
                fecha de emisión
              </span>
            )}
          </Fila>
          <Fila label="Monto">
            <span className="font-semibold tabular-nums">{monto}</span>
            {plan.length > 0 && (
              <span className="block text-xs text-neutral-400">
                total del comprobante · el plan cierra contra él (§3.7)
              </span>
            )}
            {estado.montoPromovido != null && (
              <span className="block text-xs text-neutral-400">
                ← promovido desde totales en Revisar
              </span>
            )}
          </Fila>

          <div className="mt-5 border-t pt-4">
            <p className="mb-2 text-xs font-medium text-neutral-400">
              ── Clasificación — lo aporta el sistema, no el documento ──
            </p>
            <Fila label="Rubro" marca="●" marcaClass={emisor.rubro ? 'text-green-600' : 'text-amber-600'}>
              <select
                value={estado.rubro ?? ''}
                onChange={(e) => onCambiar({ rubro: e.target.value })}
                className={`rounded border px-2 py-0.5 text-sm ${estado.rubro ? 'border-neutral-300' : 'border-amber-400'}`}
              >
                {!estado.rubro && <option value="">elegí un rubro…</option>}
                {RUBROS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              {emisor.evidenciaHistorial ? (
                <>
                  <span className="ml-2 text-xs text-green-700">{emisor.evidenciaHistorial}</span>
                  <span className="block text-xs text-neutral-400">
                    preseleccionado por tus cargas anteriores
                  </span>
                </>
              ) : (
                <span className="ml-2 text-xs text-amber-700">
                  sin historial — proveedor nuevo
                </span>
              )}
            </Fila>
            <Fila label="Subrubro" marca="●" marcaClass={emisor.subrubro ? 'text-green-600' : 'text-amber-600'}>
              <select
                value={estado.subrubro ?? ''}
                onChange={(e) => onCambiar({ subrubro: e.target.value })}
                className={`rounded border px-2 py-0.5 text-sm ${estado.subrubro ? 'border-neutral-300' : 'border-amber-400'}`}
              >
                {!estado.subrubro && <option value="">elegí un subrubro…</option>}
                {SUBRUBROS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              {emisor.subrubro && <span className="ml-2 text-xs text-green-700">✓ idem</span>}
            </Fila>
            <Fila label="Categoría" marca="●" marcaClass="text-green-600">
              <select
                value={estado.categoria}
                onChange={(e) => onCambiar({ categoria: e.target.value })}
                className="rounded border border-neutral-300 px-2 py-0.5 text-sm"
              >
                {CATEGORIAS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.etiqueta}
                  </option>
                ))}
              </select>
              <span className="ml-2 text-xs text-neutral-400">✓ default del destino</span>
            </Fila>
            <Fila label="Cuotas" marca="○" marcaClass="text-neutral-400">
              {estado.cuotas} de {estado.cuotas}{' '}
              <button
                className="rounded border border-neutral-300 px-2 py-0.5 text-xs text-neutral-500"
                title="Decorativo en el prototipo"
              >
                dividir
              </button>
            </Fila>
          </div>

          <p className="mt-4 text-xs text-neutral-500">
            ⓘ El detalle ({paresDetalle} pares) queda en el documento, no en el gasto.
          </p>
        </div>
      </div>
    </div>
  );
}
