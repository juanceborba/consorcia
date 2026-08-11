// pages/ingesta/Paso3Depurar.jsx — Paso ④ Depurar (EPIC-02 §2.4): el registro
// con datos REALES. La acción del proveedor y el rubro vienen de los resolvers
// del servidor (GET /:id/sugerencias: porCuit + historial del edificio); la
// clasificación es editable y viaja al confirm, que la re-valida (§3.5).
import { useEffect, useMemo, useState } from 'react';
import { useRubros } from '@/hooks/useRubros';
import { CONDICIONES_IVA } from '@/lib/proveedor-schema';
import { getSugerencias } from './api-ingesta.js';
import { formatearImporte, importeLimpio, parseImporte } from './numeros.js';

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

// "12/11/2024" → "2024-11-12"
function fechaAIso(fecha) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(fecha ?? '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

// El layout AFIP/ARCA escribe el CUIT sin guiones ("30717866289"); el
// contrato del confirm lo quiere con guiones ("30-71786628-9").
function cuitConGuiones(cuit) {
  const limpio = (cuit ?? '').replace(/\D/g, '');
  return limpio.length === 11
    ? `${limpio.slice(0, 2)}-${limpio.slice(2, 10)}-${limpio.slice(10)}`
    : (cuit ?? '');
}

export default function Paso3Depurar({ doc, estado, onCambiar, onVolverAlDocumento }) {
  const { sobre, modelo } = doc;
  const [sugerencias, setSugerencias] = useState(null);
  const [errorSug, setErrorSug] = useState(null);
  const { arbol } = useRubros();

  const campos = estado.campos ?? {};
  const plan = modelo.plan ?? [];
  const vencUnico = modelo.vencUnico;
  const totalPlan = plan.reduce((acc, c) => acc + parseImporte(c.monto), 0);
  const montoSugerido =
    plan.length > 0
      ? totalPlan.toFixed(2)
      : vencUnico
        ? parseImporte(vencUnico.monto).toFixed(2)
        : estado.montoPromovido != null
          ? estado.montoPromovido.toFixed(2)
          : '';

  // Opciones de rubro: solo hojas del árbol (el confirm valida soloHojas).
  const opcionesRubro = useMemo(
    () =>
      arbol.flatMap((r) =>
        r.subrubros.length > 0
          ? r.subrubros.map((h) => ({ id: h.id, nombre: `${r.nombre} › ${h.nombre}` }))
          : [{ id: r.id, nombre: r.nombre }],
      ),
    [arbol],
  );

  // Sugerencias del servidor (resolvers reales) + precarga de campos una sola vez.
  useEffect(() => {
    let vivo = true;
    getSugerencias(doc.importacionId)
      .then((sug) => {
        if (!vivo) return;
        setSugerencias(sug);
        onCambiar({
          sugerencias: sug, // la consume Paso4 para el confirm (proveedorId)
          campos: {
            monto: campos.monto ?? montoSugerido,
            fechaGasto:
              campos.fechaGasto ??
              fechaAIso(sobre.campos.find((c) => c.nombre === 'fechaEmision')?.valor) ??
              new Date().toISOString().slice(0, 10),
            periodo:
              campos.periodo ??
              (fechaAIso(sobre.campos.find((c) => c.nombre === 'fechaEmision')?.valor) ??
                new Date().toISOString().slice(0, 10)
              ).slice(0, 7),
            rubroId: campos.rubroId ?? sug.rubro?.rubroId ?? '',
            categoria: campos.categoria ?? 'A',
            concepto:
              campos.concepto ??
              `${sobre.tipologia.emisor?.nombre ?? 'Comprobante'} — ${doc.archivo.name}`,
          },
          ...(sug.proveedor.accion === 'crear'
            ? {
                proveedorNuevo: estado.proveedorNuevo ?? {
                  razonSocial: sug.proveedor.razonSocial ?? '',
                  cuit: cuitConGuiones(sug.proveedor.cuit),
                  // Normalizada (código AFIP): el documento la escribe de mil
                  // formas; el Proveedor persiste el código canónico.
                  condicionIva: sug.proveedor.datosDelDocumento?.condicionIva?.valorNorm ?? '',
                  email: sug.proveedor.datosDelDocumento?.email?.valor ?? '',
                  telefono: sug.proveedor.datosDelDocumento?.telefono?.valor ?? '',
                  direccion: sug.proveedor.datosDelDocumento?.domicilio?.valor ?? '',
                },
              }
            : {}),
        });
      })
      .catch((e) => vivo && setErrorSug(e.message));
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.importacionId]);

  const setCampo = (nombre, valor) =>
    onCambiar({ campos: { ...campos, [nombre]: valor } });

  const accion = sugerencias?.proveedor.accion;
  const prov = sugerencias?.proveedor;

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

          {errorSug && <p className="mb-3 text-sm text-red-600">{errorSug}</p>}
          {!sugerencias && !errorSug && (
            <p className="mb-3 text-sm text-neutral-400">Resolviendo proveedor y rubro…</p>
          )}

          <Fila
            label="Proveedor"
            marca={accion === 'crear' ? '▲' : '✓'}
            marcaClass={accion === 'crear' ? 'text-amber-600' : 'text-green-600'}
          >
            {accion === 'ninguna' ? (
              <>
                <span className="font-medium">
                  {prov.proveedor.razonSocial} · CUIT {prov.proveedor.cuit}
                </span>
                <span className="block text-xs text-neutral-500">acción: ninguna (ya existe)</span>
              </>
            ) : accion === 'crear' ? (
              <>
                <span className="block text-xs text-amber-700">
                  acción: crear proveedor con los datos del documento
                </span>
                {/* B8: panel completo del alta en línea — todos los campos
                    persistibles, sin salir de la mesa. La condición IVA es un
                    select de códigos canónicos (precargado del documento). */}
                <div className="mt-2 rounded-md border border-amber-200 bg-amber-50/40 p-3">
                  <p className="mb-2 text-xs font-medium text-neutral-600">
                    Proveedor nuevo — se crea al confirmar
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      className="col-span-2 rounded border border-neutral-300 bg-white px-2 py-1 text-sm"
                      placeholder="Razón social"
                      value={estado.proveedorNuevo?.razonSocial ?? ''}
                      onChange={(e) =>
                        onCambiar({
                          proveedorNuevo: { ...estado.proveedorNuevo, razonSocial: e.target.value },
                        })
                      }
                    />
                    <input
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm"
                      placeholder="CUIT"
                      value={estado.proveedorNuevo?.cuit ?? ''}
                      onChange={(e) =>
                        onCambiar({
                          proveedorNuevo: { ...estado.proveedorNuevo, cuit: e.target.value },
                        })
                      }
                    />
                    <select
                      aria-label="Condición frente al IVA del proveedor nuevo"
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm"
                      value={estado.proveedorNuevo?.condicionIva ?? ''}
                      onChange={(e) =>
                        onCambiar({
                          proveedorNuevo: {
                            ...estado.proveedorNuevo,
                            condicionIva: e.target.value,
                          },
                        })
                      }
                    >
                      <option value="">Condición IVA…</option>
                      {CONDICIONES_IVA.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.etiqueta}
                        </option>
                      ))}
                    </select>
                    <input
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm"
                      placeholder="Email"
                      value={estado.proveedorNuevo?.email ?? ''}
                      onChange={(e) =>
                        onCambiar({
                          proveedorNuevo: { ...estado.proveedorNuevo, email: e.target.value },
                        })
                      }
                    />
                    <input
                      className="rounded border border-neutral-300 bg-white px-2 py-1 text-sm"
                      placeholder="Teléfono"
                      value={estado.proveedorNuevo?.telefono ?? ''}
                      onChange={(e) =>
                        onCambiar({
                          proveedorNuevo: { ...estado.proveedorNuevo, telefono: e.target.value },
                        })
                      }
                    />
                    <input
                      className="col-span-2 rounded border border-neutral-300 bg-white px-2 py-1 text-sm"
                      placeholder="Dirección"
                      value={estado.proveedorNuevo?.direccion ?? ''}
                      onChange={(e) =>
                        onCambiar({
                          proveedorNuevo: { ...estado.proveedorNuevo, direccion: e.target.value },
                        })
                      }
                    />
                  </div>
                  {/* Lo que el documento declaró, a la vista para contrastar
                      con el código normalizado del select. */}
                  {sugerencias?.proveedor.datosDelDocumento?.condicionIva && (
                    <p className="mt-2 text-xs text-neutral-500">
                      El documento dice: "
                      {sugerencias.proveedor.datosDelDocumento.condicionIva.valor}"
                    </p>
                  )}
                </div>
              </>
            ) : (
              <span className="text-neutral-400">…</span>
            )}
          </Fila>

          <Fila label="Comprobante">
            {doc.archivo.name} · {sobre.documento.formato ?? 'formato desconocido'}
            {sobre.documento.degradacion && (
              <span className="block text-xs text-amber-700">
                ▲ {sobre.documento.degradacion.detalle}
              </span>
            )}
          </Fila>

          <Fila label="Fecha">
            <input
              type="date"
              className="rounded border border-neutral-300 px-2 py-1 text-sm"
              value={campos.fechaGasto ?? ''}
              onChange={(e) => setCampo('fechaGasto', e.target.value)}
            />
          </Fila>

          <Fila label="Período">
            <input
              className="rounded border border-neutral-300 px-2 py-1 text-sm"
              placeholder="2026-08"
              value={campos.periodo ?? ''}
              onChange={(e) => setCampo('periodo', e.target.value)}
            />
            <span className="ml-2 text-xs text-neutral-400">aaaa-mm de imputación</span>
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
                    {plan
                      .map((c) => `${c.fechaRecargo} ${importeLimpio(c.montoRecargo)}`)
                      .join(' · ')}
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
                Sin vencimiento de pago detectado — se registra con fecha de emisión
              </span>
            )}
          </Fila>

          <Fila label="Monto">
            <span className="mr-1 text-neutral-400">$</span>
            <input
              className="rounded border border-neutral-300 px-2 py-1 text-sm tabular-nums"
              placeholder="130306.21"
              value={campos.monto ?? ''}
              onChange={(e) => setCampo('monto', e.target.value)}
            />
            {plan.length > 0 && (
              <span className="block text-xs text-neutral-400">
                total del comprobante · el plan cierra contra él (§3.7)
              </span>
            )}
          </Fila>

          <div className="mt-5 border-t pt-4">
            <p className="mb-2 text-xs font-medium text-neutral-400">
              ── Clasificación — lo aporta el sistema, no el documento ──
            </p>
            <Fila
              label="Rubro"
              marca="●"
              marcaClass={campos.rubroId ? 'text-green-600' : 'text-amber-600'}
            >
              <select
                value={campos.rubroId ?? ''}
                onChange={(e) => setCampo('rubroId', e.target.value)}
                className={`rounded border px-2 py-0.5 text-sm ${campos.rubroId ? 'border-neutral-300' : 'border-amber-400'}`}
              >
                <option value="">elegí un rubro…</option>
                {opcionesRubro.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.nombre}
                  </option>
                ))}
              </select>
              {sugerencias?.rubro?.confianza === 'alta' && (
                <span className="ml-2 text-xs text-green-700">
                  ✓ {sugerencias.rubro.evidencia}
                </span>
              )}
              {sugerencias?.rubro?.confianza === 'media' && (
                <span className="ml-2 text-xs text-amber-700">
                  ▲ {sugerencias.rubro.evidencia}
                </span>
              )}
              {accion === 'crear' && (
                <span className="ml-2 text-xs text-amber-700">sin historial — proveedor nuevo</span>
              )}
            </Fila>
            <Fila label="Categoría" marca="●" marcaClass="text-green-600">
              <select
                value={campos.categoria ?? 'A'}
                onChange={(e) => setCampo('categoria', e.target.value)}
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
          </div>

          <p className="mt-4 text-xs text-neutral-500">
            ⓘ El detalle ({modelo.paresDet.length} pares) queda en el documento, no en el gasto.
          </p>
        </div>
      </div>
    </div>
  );
}
