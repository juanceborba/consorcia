// Paso ③ Revisar (EPIC-02 §2.3): el documento con la capa de resaltado y el
// panel de áreas. Iteración 5: multi-emisor.
// - Vencimientos según estrategia del emisor (§3.7): `pares`/`bloques` →
//   tabla del plan de cuotas para confirmar entera + verificación aritmética;
//   `unico` → tarjeta (fecha, monto) con la máscara ya descartada.
// - Gate `monto` (AFIP): el total se promueve explícito desde totales.
// - Áreas colapsadas por defecto; el área que necesita atención viene abierta.
// - Corrección en tres escalones (§2.3): edición inline (✏️) y asignación por
//   click (activar campo → clickear el texto en el documento).
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatearImporte, parseImporte, importeLimpio } from './numeros.js';


const SCALE_INICIAL = 1.5;
const SCALE_MIN = 0.75;
const SCALE_MAX = 3;
const SCALE_PASO = 0.25;

// Ítem (espacio PDF, y-up) → rect CSS (espacio pantalla, y-down).
function rectViewport(item, page, scale) {
  const viewport = page.getViewport({ scale });
  const [x1, y1, x2, y2] = viewport.convertToViewportRectangle([
    item.x,
    item.y,
    item.x + item.ancho,
    item.y + item.alto,
  ]);
  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

// Banda Y de un área (ancho completo de página) → rect CSS.
function bandaViewport(banda, page, scale, anchoPaginaPt) {
  const viewport = page.getViewport({ scale });
  const [x1, y1, x2, y2] = viewport.convertToViewportRectangle([
    0,
    banda.yBajo,
    anchoPaginaPt,
    banda.yAlto,
  ]);
  return { top: Math.min(y1, y2), height: Math.abs(y2 - y1) };
}

// Resumen de una línea para el área colapsada.
function resumenDe(area, modelo, estado) {
  if (area.id === 'vencimientos') {
    if (modelo?.plan?.length) {
      const n = modelo.plan.length;
      return estado.planConfirmado
        ? { texto: `${n} cuotas · cierra ✓`, clase: 'text-green-700' }
        : { texto: `${n} cuotas por confirmar`, clase: 'text-amber-700' };
    }
    if (modelo?.vencUnico) {
      return estado.vencimientoConfirmado
        ? { texto: `${modelo.vencUnico.fecha} · ${importeLimpio(modelo.vencUnico.monto)} ✓`, clase: 'text-green-700' }
        : { texto: 'por confirmar', clase: 'text-amber-700' };
    }
  }
  if (area.id === 'totales') {
    return estado.montoPromovido != null
      ? { texto: `monto ${formatearImporte(estado.montoPromovido)} ✓`, clase: 'text-green-700' }
      : { texto: 'promové el monto', clase: 'text-amber-700' };
  }
  if (area.id === 'detalle') {
    const total = modelo?.paresDet.find((p) => /^total/i.test(p.label.trim()));
    return {
      texto: `${modelo?.paresDet.length ?? 0} pares${total ? ` · TOTAL ${importeLimpio(total.valor)}` : ''}`,
      clase: 'text-neutral-500',
    };
  }
  const primero = area.items[0]?.texto ?? '';
  return {
    texto: primero.length > 48 ? `${primero.slice(0, 48)}…` : primero,
    clase: 'text-neutral-500',
  };
}

export default function Paso2Revisar({
  pdfDoc,
  archivo,
  formato,
  modelo,
  emisor,
  paginas,
  estado,
  onConfirmarPlan,
  onConfirmarVencimiento,
  onPromoverMonto,
  onEditarCampo,
}) {
  const camposEditados = estado.camposEditados;
  // URL local para la ruta imagen (carga manual asistida, §8.1).
  const urlImagen = useMemo(
    () => (archivo ? URL.createObjectURL(archivo) : null),
    [archivo],
  );
  useEffect(() => () => urlImagen && URL.revokeObjectURL(urlImagen), [urlImagen]);
  const [scale, setScale] = useState(SCALE_INICIAL);
  const [viewportSize, setViewportSize] = useState(null);
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [hoveredIdxs, setHoveredIdxs] = useState(null);
  const [hoveredArea, setHoveredArea] = useState(null);
  const [selectedIdx, setSelectedIdx] = useState(null);
  const [campoActivo, setCampoActivo] = useState(null); // key `${areaId}:${idx}`
  const [editandoKey, setEditandoKey] = useState(null); // edición inline abierta
  // Visor multi-página: la página pdf.js se carga on-demand y se cachea;
  // el overlay muestra solo los ítems de la página en pantalla.
  const [paginaActual, setPaginaActual] = useState(1);
  const [page, setPage] = useState(null);
  const [paginaPt, setPaginaPt] = useState(null);
  const paginasCacheRef = useRef(new Map());
  // El área que necesita atención viene abierta; el resto colapsa (§2.3).
  const areaAtencion = emisor.gate === 'monto' ? 'totales' : 'vencimientos';
  const [colapsadas, setColapsadas] = useState(
    () => new Set([...modelo.areas.map((a) => a.id).filter((id) => id !== areaAtencion), 'sin-clasificar']),
  );
  const [error, setError] = useState(null);
  const canvasRef = useRef(null);
  const renderIdRef = useRef(0);

  // Gate resuelto → el área de atención queda colapsable con resumen verde.
  const gateResuelto =
    estado.planConfirmado || estado.vencimientoConfirmado || estado.montoPromovido != null;
  useEffect(() => {
    if (gateResuelto) setColapsadas((prev) => new Set([...prev, areaAtencion]));
  }, [gateResuelto, areaAtencion]);

  // Esc cancela el campo activo (asignación por click).
  useEffect(() => {
    if (!campoActivo) return;
    const onKey = (e) => e.key === 'Escape' && setCampoActivo(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [campoActivo]);

  // Carga de la página actual (cacheada). El token evita que una carga
  // lenta de la página N-1 pise el estado si el usuario ya pasó a la N+1.
  useEffect(() => {
    if (!pdfDoc) return;
    let vivo = true;
    const cache = paginasCacheRef.current;
    // Mientras carga y renderiza la página nueva, sin overlay: los rects del
    // viewport anterior no corresponden a esta página.
    setViewportSize(null);
    (async () => {
      if (!cache.has(paginaActual)) {
        const pdfPage = await pdfDoc.getPage(paginaActual);
        const vp = pdfPage.getViewport({ scale: 1 });
        cache.set(paginaActual, {
          pdfPage,
          paginaPt: { ancho: vp.width, alto: vp.height },
        });
      }
      if (!vivo) return;
      const entrada = cache.get(paginaActual);
      setPage(entrada.pdfPage);
      setPaginaPt(entrada.paginaPt);
    })();
    return () => {
      vivo = false;
    };
  }, [pdfDoc, paginaActual]);

  // Render del canvas cada vez que cambia page/scale (y al remontar el paso)
  useEffect(() => {
    if (!page || !canvasRef.current) return;
    const renderId = ++renderIdRef.current;
    let renderTask = null;
    (async () => {
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      renderTask = page.render({ canvasContext: canvas.getContext('2d'), viewport });
      try {
        await renderTask.promise;
        if (renderId === renderIdRef.current) {
          setViewportSize({ width: viewport.width, height: viewport.height });
        }
      } catch (e) {
        if (e?.name !== 'RenderingCancelledException') setError(String(e));
      }
    })();
    return () => renderTask?.cancel();
  }, [page, scale]);

  // El overlay cubre TODOS los ítems de la página en pantalla (no solo los
  // de áreas): cualquier texto es clickeable para la asignación manual. Son
  // los mismos objetos que pueblan las áreas (por idx), así que el hover
  // bidireccional sigue funcionando.
  const todosLosItems = useMemo(
    () =>
      modelo ? modelo.posiciones.filter((it) => it.pagina === paginaActual) : [],
    [modelo, paginaActual],
  );

  const idxsActivos = useMemo(() => {
    const s = new Set(hoveredIdxs ?? []);
    if (hoveredIdx !== null) s.add(hoveredIdx);
    if (selectedIdx !== null) s.add(selectedIdx);
    return s;
  }, [hoveredIdx, hoveredIdxs, selectedIdx]);

  const areaHover = modelo?.areas.find((a) => a.id === hoveredArea) ?? null;

  const toggleColapsada = (id) =>
    setColapsadas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Click en un rectángulo del documento: con campo activo → ASIGNAR (§2.3
  // escalón 2, con provenance humana); sin campo activo → seleccionar en panel.
  const clickEnDocumento = (it) => {
    if (campoActivo) {
      onEditarCampo(campoActivo, { valor: it.texto, origen: 'click', idx: it.idx });
      setCampoActivo(null);
      return;
    }
    setSelectedIdx(it.idx);
    if (!modelo) return;
    const area = modelo.areas.find((a) => a.items.some((o) => o.idx === it.idx));
    const areaId = area ? area.id : 'sin-clasificar';
    if (colapsadas.has(areaId)) toggleColapsada(areaId);
    // Esperar a que React expanda la sección antes de scrollear.
    setTimeout(() => {
      const el =
        document.querySelector(`[data-proto-item="${it.idx}"]`) ??
        [...document.querySelectorAll('[data-proto-items]')].find((el) =>
          el.dataset.protoItems.split(',').includes(String(it.idx)),
        );
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 50);
  };

  const zoom = (delta) =>
    setScale((s) => Math.min(SCALE_MAX, Math.max(SCALE_MIN, +(s + delta).toFixed(2))));

  if (error) return <div className="p-8 font-mono text-red-600">Error: {error}</div>;

  // Fila de campo (áreas genéricas y sin clasificar): activable para asignar,
  // editable inline con ✏️, con badge si el humano la tocó.
  // Es función de render (no componente): un componente inline se remontaría
  // en cada render y la edición perdería el foco.
  const renderFilaCampo = (areaId, it) => {
    const key = `${areaId}:${it.idx}`;
    const edit = camposEditados[key];
    const activo = campoActivo === key;
    if (editandoKey === key) {
      return (
        <li key={key} data-campo-key={key} className="rounded border border-amber-400 bg-white px-2 py-1">
          <input
            autoFocus
            defaultValue={edit?.valor ?? it.texto}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onEditarCampo(key, {
                  valor: e.target.value,
                  origen: 'teclado',
                  idx: edit?.idx ?? it.idx,
                });
                setEditandoKey(null);
              }
              if (e.key === 'Escape') setEditandoKey(null);
            }}
            onBlur={(e) => {
              onEditarCampo(key, {
                valor: e.target.value,
                origen: 'teclado',
                idx: edit?.idx ?? it.idx,
              });
              setEditandoKey(null);
            }}
            className="w-full rounded border border-neutral-300 px-1 py-0.5 text-xs"
          />
        </li>
      );
    }
    return (
      <li
        key={key}
        data-campo-key={key}
        data-proto-item={it.idx}
        onClick={() => setCampoActivo(activo ? null : key)}
        onMouseEnter={() => setHoveredIdx(edit?.idx ?? it.idx)}
        onMouseLeave={() => setHoveredIdx(null)}
        className={`group flex cursor-pointer items-baseline gap-1 rounded border px-2 py-1 text-xs ${
          activo
            ? 'border-amber-500 bg-amber-50 ring-1 ring-amber-500'
            : edit
              ? 'border-green-300 bg-green-50/50'
              : it.idx === selectedIdx
                ? 'border-amber-500 bg-amber-50'
                : it.idx === hoveredIdx
                  ? 'border-amber-300 bg-amber-50/50'
                  : 'border-neutral-200'
        }`}
      >
        <span className="break-all">{edit?.valor ?? it.texto}</span>
        {edit && (
          <span className="ml-1 shrink-0 rounded bg-green-100 px-1 text-[10px] text-green-800">
            editado por vos
          </span>
        )}
        <button
          title="Editar a mano"
          onClick={(e) => {
            e.stopPropagation();
            setEditandoKey(key);
          }}
          className="ml-auto shrink-0 text-neutral-300 hover:text-neutral-600 group-hover:text-neutral-400"
        >
          ✏️
        </button>
      </li>
    );
  };

  return (
    <div className="flex h-full">
      {/* Documento */}
      <div className="flex-1 overflow-auto p-6">
        <div className="mb-3 flex items-center gap-2">
          <button
            className="rounded border bg-white px-3 py-1 text-sm disabled:opacity-40"
            onClick={() => zoom(-SCALE_PASO)}
            disabled={scale <= SCALE_MIN}
          >
            −
          </button>
          <span className="w-16 text-center text-sm tabular-nums">{Math.round(scale * 100)}%</span>
          <button
            className="rounded border bg-white px-3 py-1 text-sm disabled:opacity-40"
            onClick={() => zoom(SCALE_PASO)}
            disabled={scale >= SCALE_MAX}
          >
            +
          </button>
          <span className="ml-auto flex items-center gap-1 text-xs text-neutral-500">
            {emisor.nombre} ·
            {paginas > 1 ? (
              <>
                <button
                  className="rounded border bg-white px-1.5 py-0.5 disabled:opacity-40"
                  disabled={paginaActual <= 1}
                  onClick={() => setPaginaActual((p) => p - 1)}
                  aria-label="Página anterior"
                  title="Página anterior"
                >
                  ‹
                </button>
                <span className="tabular-nums">
                  página {paginaActual} de {paginas}
                </span>
                <button
                  className="rounded border bg-white px-1.5 py-0.5 disabled:opacity-40"
                  disabled={paginaActual >= paginas}
                  onClick={() => setPaginaActual((p) => p + 1)}
                  aria-label="Página siguiente"
                  title="Página siguiente"
                >
                  ›
                </button>
              </>
            ) : (
              <span className="tabular-nums">página 1 de 1</span>
            )}
          </span>
        </div>

        {formato === 'jpeg' || formato === 'png' ? (
          // Imagen: la capa 2 no existe (PRD-05-08 §6.6) — carga manual con
          // el documento a la vista (§8.1). No hay overlay de coordenadas.
          <div className="relative shadow-lg">
            <img
              src={urlImagen}
              alt={archivo?.name ?? 'documento'}
              className="block max-w-full"
            />
          </div>
        ) : page && paginaPt ? (          <div
            className="relative shadow-lg"
            style={viewportSize ? { width: viewportSize.width, height: viewportSize.height } : undefined}
          >
            {/* El canvas tiene que estar montado SIEMPRE (ver iteración 1). */}
            <canvas ref={canvasRef} className="absolute inset-0 block" />
            {/* La degradación se mide sobre los ítems de la página 1
                (PRD-05-08 §6.8): el aviso va solo ahí. */}
            {viewportSize && paginaActual === 1 && modelo.coordsDegradadas && (
              <div className="absolute left-2 right-2 top-2 z-10 rounded border border-amber-400 bg-amber-50/95 px-3 py-2 text-xs text-amber-900">
                ▲ Este documento no permite el resaltado exacto: la extracción devolvió
                coordenadas degradadas ({modelo.pctFuera}% de los ítems fuera de página).
                Los valores son correctos; la verificación visual es manual (PRD-05-08 §6.8).
              </div>
            )}
            {viewportSize && !modelo.coordsDegradadas && (
              <div className="absolute inset-0">
                {/* Rectángulos por ítem */}
                {todosLosItems.map((it) => {
                  const r = rectViewport(it, page, scale);
                  const activo = idxsActivos.has(it.idx);
                  return (
                    <div
                      key={it.idx}
                      onClick={() => clickEnDocumento(it)}
                      title={it.texto}
                      className={
                        activo
                          ? 'absolute cursor-pointer border-2 border-amber-500 bg-amber-400/40'
                          : campoActivo
                            ? 'absolute cursor-crosshair border border-sky-500/50 bg-sky-300/10 hover:border-green-500 hover:bg-green-300/30'
                            : 'absolute cursor-pointer border border-sky-500/50 bg-sky-300/10 hover:border-amber-500 hover:bg-amber-400/40'
                      }
                      style={{ left: r.left, top: r.top, width: r.width, height: r.height }}
                    />
                  );
                })}

                {/* Hover de área: atenuar el resto + resaltar la región.
                    pointer-events-none: no tapa el PDF ni los rects. Las
                    bandas se computaron sobre las anclas de la página 1:
                    solo tienen sentido ahí. */}
                {paginaActual === 1 &&
                  areaHover &&
                  (() => {
                    const bandasVp = areaHover.bandas
                      .map((b) => bandaViewport(b, page, scale, paginaPt.ancho))
                      .sort((a, b) => a.top - b.top);
                    // Dim = complemento vertical de las bandas.
                    const dims = [];
                    let cursor = 0;
                    for (const b of bandasVp) {
                      if (b.top > cursor) dims.push({ top: cursor, height: b.top - cursor });
                      cursor = Math.max(cursor, b.top + b.height);
                    }
                    if (cursor < viewportSize.height)
                      dims.push({ top: cursor, height: viewportSize.height - cursor });
                    return (
                      <>
                        {dims.map((d, i) => (
                          <div
                            key={`dim-${i}`}
                            className="pointer-events-none absolute left-0 w-full bg-neutral-900/35"
                            style={{ top: d.top, height: d.height }}
                          />
                        ))}
                        {bandasVp.map((b, i) => (
                          <div
                            key={`band-${i}`}
                            className="pointer-events-none absolute left-0 w-full border-y-2 border-amber-500 bg-amber-400/20"
                            style={{ top: b.top, height: b.height }}
                          />
                        ))}
                      </>
                    );
                  })()}
              </div>
            )}
          </div>
        ) : (
          <div className="p-8 text-sm text-neutral-500">Cargando PDF…</div>
        )}
      </div>

      {/* Panel de áreas */}
      <div
        className="w-[28rem] overflow-auto border-l bg-white p-4"
        onClick={(e) => {
          // Click en el fondo del panel desactiva el campo activo.
          if (campoActivo && !e.target.closest('[data-campo-key]')) setCampoActivo(null);
        }}
      >
        {/* Hint de asignación por click (§2.3 escalón 2) */}
        {campoActivo && (
          <div className="sticky top-0 z-10 mb-2 flex items-center gap-2 rounded border border-amber-400 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
            <span>clickeá el texto en el documento para asignarlo · Esc cancela</span>
            <button
              className="ml-auto rounded px-1 hover:bg-amber-100"
              onClick={() => setCampoActivo(null)}
            >
              ✕
            </button>
          </div>
        )}

        {modelo?.areas.map((area) => {
          const colapsada = colapsadas.has(area.id);
          const resumen = resumenDe(area, modelo, estado);
          const pendiente =
            (area.id === 'vencimientos' && !(estado.planConfirmado || estado.vencimientoConfirmado)) ||
            (area.id === 'totales' && emisor.gate === 'monto' && estado.montoPromovido == null);
          return (
            <section key={area.id} className="mb-2 rounded border border-neutral-200">
              <button
                className="flex w-full items-center gap-2 rounded-t px-2 py-1.5 text-left text-sm font-medium hover:bg-amber-50"
                onClick={() => toggleColapsada(area.id)}
                onMouseEnter={() => setHoveredArea(area.id)}
                onMouseLeave={() => setHoveredArea(null)}
                onFocus={() => setHoveredArea(area.id)}
                onBlur={() => setHoveredArea(null)}
              >
                <span className="text-neutral-400">{colapsada ? '▸' : '▾'}</span>
                <span>{area.etiqueta}</span>
                {pendiente && (
                  <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-800">
                    ▲ por confirmar
                  </span>
                )}
                {colapsada && (
                  <span className={`truncate text-xs font-normal ${resumen.clase}`}>
                    {resumen.texto}
                  </span>
                )}
                <span className="ml-auto shrink-0 rounded bg-neutral-100 px-1.5 text-xs text-neutral-500">
                  {area.id === 'vencimientos'
                    ? modelo.plan
                      ? `${modelo.plan.length} cuotas`
                      : '1 vencimiento'
                    : area.tipo === 'lista-de-pares'
                      ? `${modelo.paresDet.length} pares`
                      : `${area.items.length} campos`}
                </span>
              </button>

              {!colapsada && area.id === 'detalle' && (
                <ul className="border-t px-2 py-1">
                  {modelo.paresDet.map((par, i) => (
                    <li
                      key={i}
                      data-proto-items={par.idxs.join(',')}
                      onMouseEnter={() => setHoveredIdxs(par.idxs)}
                      onMouseLeave={() => setHoveredIdxs(null)}
                      className={`flex cursor-default items-baseline gap-1 rounded px-1 py-0.5 text-xs ${
                        par.idxs.some((idx) => idxsActivos.has(idx)) ? 'bg-amber-50' : ''
                      }`}
                    >
                      <span className="text-neutral-700">{par.label}</span>
                      <span className="mx-1 flex-1 border-b border-dotted border-neutral-300" />
                      <span className="font-medium tabular-nums">{par.valor}</span>
                    </li>
                  ))}
                </ul>
              )}

              {!colapsada && area.id === 'vencimientos' && modelo.plan && (
                <div className="border-t px-2 py-2">
                  {/* Plan de cuotas (§3.7): tabla para confirmar entera */}
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-[10px] text-neutral-400">
                        <th className="py-0.5 pr-1 font-medium">Cuota</th>
                        <th className="py-0.5 pr-1 font-medium">Vencimiento</th>
                        <th className="py-0.5 pr-1 font-medium">Monto</th>
                        <th className="py-0.5 pr-1 font-medium">Venc. c/recargo</th>
                        <th className="py-0.5 font-medium">Monto c/recargo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {modelo.plan.map((c) => (
                        <tr
                          key={c.numero}
                          data-proto-items={c.idxs.join(',')}
                          onMouseEnter={() => setHoveredIdxs(c.idxs)}
                          onMouseLeave={() => setHoveredIdxs(null)}
                          className={`border-t border-neutral-100 ${
                            c.idxs.some((idx) => idxsActivos.has(idx)) ? 'bg-amber-50' : ''
                          }`}
                        >
                          <td className="py-1 pr-1 font-medium">{c.numero}</td>
                          <td className="py-1 pr-1">{c.fecha}</td>
                          <td className="py-1 pr-1 tabular-nums">{importeLimpio(c.monto)}</td>
                          <td className="py-1 pr-1 text-neutral-500">{c.fechaRecargo}</td>
                          <td className="py-1 tabular-nums text-neutral-500">
                            {importeLimpio(c.montoRecargo)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Verificación aritmética obligatoria (§3.7) */}
                  {modelo.verificacionPlan &&
                    (modelo.verificacionPlan.cierra ? (
                      <p className="mt-2 text-xs text-green-700">
                        ✓ el plan cierra contra el total del comprobante:{' '}
                        {formatearImporte(modelo.verificacionPlan.suma)}
                      </p>
                    ) : (
                      <p className="mt-2 text-xs text-amber-700">
                        ▲ el plan suma {formatearImporte(modelo.verificacionPlan.suma)} y el total
                        del comprobante es {formatearImporte(modelo.verificacionPlan.total)}:
                        diferencia {formatearImporte(Math.abs(modelo.verificacionPlan.diferencia))}
                      </p>
                    ))}

                  {estado.planConfirmado ? (
                    <p className="mt-2 text-xs font-medium text-green-700">
                      ✓ plan de {modelo.plan.length} cuotas confirmado
                    </p>
                  ) : (
                    <button
                      onClick={onConfirmarPlan}
                      className="mt-2 rounded bg-amber-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-600"
                    >
                      Confirmar plan de {modelo.plan.length} cuotas
                    </button>
                  )}
                </div>
              )}

              {/* Vencimiento único (estrategia `uno`): tarjeta para confirmar,
                  con la máscara ya descartada por los finders */}
              {!colapsada && area.id === 'vencimientos' && modelo.vencUnico && (
                <div className="border-t px-2 py-2">
                  <div
                    data-proto-items={modelo.vencUnico.idxs.join(',')}
                    onMouseEnter={() => setHoveredIdxs(modelo.vencUnico.idxs)}
                    onMouseLeave={() => setHoveredIdxs(null)}
                    className={`rounded border p-2 text-xs ${
                      modelo.vencUnico.idxs.some((idx) => idxsActivos.has(idx))
                        ? 'border-amber-400 bg-amber-50'
                        : 'border-neutral-200'
                    }`}
                  >
                    <p>
                      <span className="text-neutral-500">Vencimiento </span>
                      <span className="font-medium">{modelo.vencUnico.fecha}</span>
                    </p>
                    <p>
                      <span className="text-neutral-500">Monto </span>
                      <span className="font-medium tabular-nums">
                        {importeLimpio(modelo.vencUnico.monto)}
                      </span>
                    </p>
                    {emisor.notaVencimiento && (
                      <p className="mt-1 text-neutral-500">{emisor.notaVencimiento}</p>
                    )}
                  </div>
                  {estado.vencimientoConfirmado ? (
                    <p className="mt-2 text-xs font-medium text-green-700">
                      ✓ vencimiento y monto confirmados
                    </p>
                  ) : (
                    <button
                      onClick={onConfirmarVencimiento}
                      className="mt-2 rounded bg-amber-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-600"
                    >
                      Confirmar vencimiento y monto
                    </button>
                  )}
                </div>
              )}

              {/* Gate `monto` (AFIP): el total se promueve explícito (§3.6) */}
              {!colapsada && area.id === 'totales' && emisor.gate === 'monto' && modelo.total && (
                <div className="border-t px-2 py-2">
                  <div
                    data-proto-items={modelo.total.idxs.join(',')}
                    onMouseEnter={() => setHoveredIdxs(modelo.total.idxs)}
                    onMouseLeave={() => setHoveredIdxs(null)}
                    className="rounded border border-neutral-200 p-2 text-xs"
                  >
                    <span className="text-neutral-500">Total del comprobante </span>
                    <span className="font-medium tabular-nums">
                      {formatearImporte(parseImporte(modelo.total.valor))}
                    </span>
                  </div>
                  {estado.montoPromovido != null ? (
                    <p className="mt-2 text-xs font-medium text-green-700">
                      ✓ monto promovido al registro
                    </p>
                  ) : (
                    <button
                      onClick={() => onPromoverMonto(parseImporte(modelo.total.valor))}
                      className="mt-2 rounded bg-amber-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-600"
                    >
                      Usar como monto del gasto
                    </button>
                  )}
                </div>
              )}

              {!colapsada && !area.virtual && area.id !== 'vencimientos' && area.tipo !== 'lista-de-pares' && (
                <ul className="space-y-1 border-t px-2 py-1">
                  {area.items.map((it) => renderFilaCampo(area.id, it))}
                  {area.items.length === 0 && (
                    <li className="px-1 py-1 text-xs text-neutral-400">
                      Sin campos: no se encontró la ancla en el documento.
                    </li>
                  )}
                </ul>
              )}
            </section>
          );
        })}

        {/* Sin clasificar */}
        {modelo && (
          <section className="mb-2 rounded border border-dashed border-neutral-300">
            <button
              className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm font-medium text-neutral-500 hover:bg-neutral-50"
              onClick={() => toggleColapsada('sin-clasificar')}
            >
              <span className="text-neutral-400">
                {colapsadas.has('sin-clasificar') ? '▸' : '▾'}
              </span>
              <span>Sin clasificar</span>
              <span className="ml-auto rounded bg-neutral-100 px-1.5 text-xs text-neutral-500">
                {modelo.sinClasificar.length} ítems
              </span>
            </button>
            {!colapsadas.has('sin-clasificar') && (
              <ul className="space-y-1 border-t px-2 py-1">
                {modelo.sinClasificar.map((it) => renderFilaCampo('sin-clasificar', it))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
