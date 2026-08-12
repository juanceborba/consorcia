---
title: "EPIC-02: Mesa de Ingesta — de documento a entidad, con gates visuales"
description: "Diseño de producto y plan e2e de la superficie única de ingesta documental: subir cualquier documento, autodetectar campos con confianza declarada y provenance, revisar en pantalla completa con gates visuales, y confirmar la inserción con auditoría de quién subió y quién insertó. Aplica a todos los módulos, no solo a gastos."
author: "ConsorcIA Team"
date: 2026-08-04
status: "propuesta"
priority: "P1"
tags: [ui, ux, ingesta, importacion, ocr, pdf-inspector, anydoc, mobile, auditoria, confianza, e2e, consorcIA]
outcomes:
  - "Definir el workflow diario del administrador sobre la mesa de ingesta"
  - "Fijar el contrato documento → entidad y el registry de destinos"
  - "Especificar la autodetección de campos con confianza y provenance visual"
  - "Diseñar los gates de control y la auditoría de upload e inserción"
  - "Enumerar los módulos y workflows donde la mesa se reutiliza"
  - "Plan e2e por slices con dependencias y criterios de aceptación"
---

# EPIC-02: Mesa de Ingesta

> **Una sola superficie para todo documento que entra al sistema.** El administrador suelta un archivo, ve los campos que el sistema detectó con su nivel de confianza y de dónde salió cada uno, corrige lo que haga falta, y confirma. Nada se inserta sin que un humano lo vea. Pantalla completa en desktop, hojas apiladas en mobile.

**Base técnica:** [[PRD-05-08 pdf-inspector]] — la capa 1 determinística ya está validada y adoptada, con `provenance` por campo (página + coordenada, celda, o línea). Esta EPIC es la superficie de producto que se apoya en eso.

**Reemplaza y generaliza:** `PRD-04-07 Importación Inteligente §5` diseñó un preview de tabla plana para un único caso (PDF de expensas → gastos). Esta EPIC lo sube a superficie reutilizable con mapeo a entidad arbitraria.

---

## 1. Principios de UX

Los cinco no son negociables porque cada uno resuelve un fallo concreto que la validación de `PRD-05-08 §6` encontró en documentos argentinos reales.

| Principio | Qué significa | Por qué |
|---|---|---|
| **1. Nada se inserta a ciegas** | Toda inserción pasa por una pantalla de revisión. Sin excepción, sin "modo experto" que la saltee | El extractor acierta el 95% y falla el 5%; el 5% son importes que se propagan a las expensas de todos los propietarios |
| **2. Todo campo dice de dónde salió** | Hover o tap en un campo resalta la región exacta del documento | `pdf-inspector` devuelve coordenadas. Verificar un monto sin buscarlo a mano es la diferencia entre revisar y confiar |
| **3. La confianza es una banda, no un número** | Tres estados visuales: listo / revisar / falta. Nunca "87%" al usuario | Un porcentaje invita a negociar con el umbral. Una banda invita a mirar |
| **4. La ambigüedad se muestra, no se resuelve sola** | Varios candidatos → se muestran todos y elige el humano | EPE emite tres vencimientos con recargo en el mismo PDF; Personal muestra el total enmascarado en el cupón y correcto en el detalle |
| **5. Lo que no se puede leer se dice en castellano** | "Encontramos tres fechas posibles" y no `ambiguous_date_candidates` | La política de `PRD-05-08 §8`: extracción parcial, aviso claro, carga manual asistida |

---

## 2. El workflow diario

El administrador de un consorcio hace esto entre cinco y treinta veces por mes. **Cada segundo y cada click cuentan.**

```
  ①  SOLTAR            ②  RECONOCER          ③  REVISAR            ④  DEPURAR             ⑤  CONFIRMAR
  ───────────          ─────────────         ──────────            ──────────             ────────────
  Arrastra o saca      <100ms, sin spinner   El documento:         El registro:           Un botón que dice
  una foto.            perceptible para      áreas, candidatos,    solo lo que va         exactamente qué va
  Formato por          PDF de texto.         selección del         a persistir, con       a crear.
  magic bytes,         Detecta destino       humano. Evidencia.    lo que el doc no       Auditoría sellada.
  no por extensión.    y precarga campos.                         tiene: rubro, cuotas.
```

### 2.1 Paso ① — Soltar

**Entradas, en orden de frecuencia real:** arrastrar al drop zone · pegar del portapapeles (`Ctrl+V` de un screenshot es lo más común para comprobantes de transferencia) · cámara en mobile · selector de archivos · **email** (el administrador reenvía la factura del prestador a una casilla del edificio, vía `PRD-05-01 AgentMail`).

Se aceptan **varios archivos a la vez**. Cada uno abre su propia mesa; las mesas se apilan en una cola lateral con su estado. El administrador que descarga ocho facturas del portal las suelta juntas.

**Detección de duplicados en el drop, antes de procesar.** Hash SHA-256 del archivo contra los documentos del edificio: *"Esta factura ya la cargaste el 3/8 como Gasto #412 — ¿ver el gasto, o cargarla igual?"*. Barato de implementar, y evita el error más caro y más frecuente de la carga manual.

### 2.2 Paso ② — Reconocer

Dos preguntas en paralelo, las dos con salida visible:

1. **¿Qué documento es?** → tipo (factura de servicio, comprobante AFIP, liquidación de terceros, transferencia, recibo de sueldo, acta, planilla).
2. **¿A qué entidad alimenta?** → el destino (`Gasto`, `Proveedor`, `Cobro`, `Unidad`, `Documento`…). Ver el registry de §3.

El tipo detectado **se muestra como un chip editable arriba**, nunca como una decisión silenciosa: `[ Factura de servicio ▾ ] → crea un Gasto`. Si el sistema se equivocó, el administrador cambia el chip y la mesa se reconfigura con otro juego de campos. Es un `select`, no un wizard.

Para PDFs de texto esto es **sub-30ms** (`PRD-05-08 §6.1`), así que no hay pantalla de carga: la mesa aparece ya poblada. El spinner queda solo para la capa 2 (fotos y escaneados), donde sí hay segundos de VLM y ahí sí corresponde el estado de progreso con la cola async.

### 2.3 Paso ③ — Revisar y seleccionar: el documento (desktop, pantalla completa)

El paso ③ es sobre la **evidencia**: qué dice el documento, qué elige el humano, qué acciones de entidad se disparan. Nada de esto persiste todavía — es la materia prima del paso ④.

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│  ← Volver          EPE — Factura de servicio ▾                    3 de 8 ⌄       │
├───────────────────────────────────────┬──────────────────────────────────────────┤
│                                       │  ▼ Quién factura                         │
│   ┌─────────────────────────────┐    │    EPE · CUIT 30-54578816-7              │
│   │                             │    │    acción: (ya existe ✓) crear · actualizar│
│   │   EPE                       │    │                                          │
│   │   Fecha Vto ▓▓▓▓▓▓▓         │◄───┼─ ▼ Vencimientos          ▲ elegir uno   │
│   │   15/10/2025                │    │    ┌─────────┐ ┌─────────┐               │
│   │   Importe  ▓▓▓▓▓▓▓          │    │    │Cuota 2  │ │Recargo 1│  …4 pares     │
│   │   $65.153,10                │    │    │15/10/25 │ │25/09/25 │               │
│   │                             │    │    │$65.153,10│ │$65.744,38│              │
│   │   Vencimiento con recargo   │    │    └─────────┘ └─────────┘               │
│   │   25/09  $65.744,38         │    │                                          │
│   │   27/10  $65.744,37         │    │  ▼ Período y consumo      ● completo     │
│   │                             │    │  ▶ Detalle de facturación (14 pares)     │
│   │   El hover en un área       │    │  ▶ Sin clasificar (ruido del doc)        │
│   │   resalta su región y       │    │                                          │
│   │   atenúa el resto.          │    │  ▲ 1 área por revisar                    │
│   └─────────────────────────────┘    │                                          │
│   ◀  pág 1 de 1  ▶     ⊕ ⊖  ⤢       │                                          │
├───────────────────────────────────────┴──────────────────────────────────────────┤
│  ⓘ Subido por Ana Gómez · hoy 14:32 · desde archivo                              │
│                          [ Descartar ]  [ Guardar borrador ]  [ Depurar el registro → ] │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**Lo que hace que esta pantalla funcione:**

- **El resaltado bidireccional es la pieza central.** Foco en un campo → se resalta su región en el documento y se hace scroll hasta ella. Al revés: click en una región del documento → se ofrece asignarla al campo activo. Es posible porque `extractTextWithPositions` da página + x + y + ancho + alto (`PRD-05-08 §1.1`). **Sin esto la revisión es un acto de fe y el principio 1 no se cumple.** Prototipado y validado (§9).
- **El dato mal interpretado se corrige sin salir de la mesa, en tres escalones.** 1) **Edición en línea**: tipeás el valor correcto. 2) **Asignación por click**: activás el campo y clickeás el texto en el documento — el campo toma ese texto *y su provenance*; es la carga manual asistida de `PRD-05-08 §8.1` convertida en gesto, y es lo que hace que un campo vacío o mal leído no sea fricción sino dos clicks. 3) **Alta manual de una fila**: un par del detalle o una cuota del plan que el extractor no vio. Todo lo que entra por vía humana queda marcado como tal (origen `humano`, va al diff de `camposEditados`): la banda distingue "lo leyó la máquina" de "lo pusiste vos", y el porcentaje de campos tocados por humanos es exactamente la métrica de calidad del extractor del §5.
- **El documento no es una miniatura decorativa.** Ocupa la mitad de la pantalla, con zoom y paginado. Es la fuente de verdad, y el administrador la va a mirar.
- **Las áreas ámbar están arriba; dentro de cada área los campos siguen el orden del documento** (§3.4). Lo que necesita atención se ve primero: si hay un solo campo dudoso, su área es la primera de la lista y el campo está abierto. **Las áreas se muestran colapsadas por defecto** a una línea (etiqueta + resumen + contador de campos); las ámbar vienen abiertas.
- **Los candidatos se muestran como chips seleccionables con su explicación** (`Cuota 2, sin recargo`). No un dropdown que hay que abrir. El par (fecha + importe) se elige como unidad. Cuando el tipo de comprobante declara estructura `cuotas`, el área muestra en cambio el **plan completo como tabla para confirmar** (§3.7) — ahí no hay elección, hay verificación.
- **Las acciones de entidad son dinámicas y visibles**: el campo proveedor no es texto, es un estado con acción (`ya existe` / `crear` / `actualizar` con diff). Ver §3.6.
- **La selección es por exclusión, no por inclusión** (§3.6): avanza todo lo que el registry declara, el humano desmarca ruido. Seleccionar de cero es trabajo; desmarcar es revisión.
- **La cola de los otros 7 documentos está arriba a la derecha** (`3 de 8 ⌄`), con navegación por teclado. El administrador que soltó ocho facturas las procesa sin volver a una lista.
- **El gate del paso:** no se avanza a ④ con un campo crítico sin resolver (sin vencimiento elegido, sin acción de proveedor decidida). El botón muestra el motivo al lado.

**Atajos** (el usuario diario los va a aprender): `Tab` siguiente campo · `Enter` acepta el valor detectado y avanza · `1..9` elige candidato · `Espacio` resalta en el documento · `⌘↵` avanza a depurar · `→` siguiente documento de la cola.

### 2.4 Paso ④ — Depurar: el registro (desktop)

El paso ④ es sobre la **intención**: lo que va a quedar en el sistema. Entra lo seleccionado en ③ más los campos que el documento no tiene y el sistema aporta — rubro, subrubro, categoría, cuotas. Es una sola columna, sin el documento al lado (sigue accesible con "Volver al documento", y cualquier campo conserva su salto de provenance).

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│  ← Volver al documento     EPE — Factura de servicio              3 de 8 ⌄       │
├──────────────────────────────────────────────────────────────────────────────────┤
│  REGISTRO: GASTO                                                  3 de 8 ⌄       │
│                                                                                  │
│  Proveedor      EPE — Empresa Prov. de Energía · CUIT 30-54578816-7             │
│                 acción: ninguna (ya existe)                        ✓             │
│  Comprobante    Factura B · 0006-99376541 · emisión 29/08/2025     ✓             │
│  Período        12/06 – 12/08/2025                                 ✓             │
│  Vencimiento    15/10/2025 · Cuota 2, sin recargo   ← elegido en ③ ✓            │
│  Monto          $ 65.153,10                                        ✓             │
│                                                                                  │
│  ── Clasificación — lo aporta el sistema, no el documento ──                     │
│  ● Rubro        Luz y fuerza motriz          ✓ últimas 6 de EPE, unánime        │
│  ● Subrubro     Energía eléctrica            ✓ idem                              │
│  ● Categoría    A — Común                    ✓ default del destino               │
│  ○ Cuotas       1 de 1  [dividir]                                                │
│                                                                                  │
│  ⓘ El detalle (14 pares) queda en el documento, no en el gasto · ver             │
├──────────────────────────────────────────────────────────────────────────────────┤
│  ⓘ Subido por Ana Gómez · hoy 14:32 · desde archivo                              │
│                          [ Descartar ]  [ Guardar borrador ]  [ ✓ Crear el gasto ] │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**Por qué dos pasos y no una pantalla única:** en ③ el usuario piensa "¿qué dice el papel?"; en ④ piensa "¿qué va a quedar?". Mezclarlos obliga a tener rubro y cuotas compitiendo con candidatos de vencimiento en la misma columna. La frontera es exactamente la de §3.5: ③ produce el *documento interpretado*, ④ produce la *intención de registro*. En el caso recurrente (proveedor conocido, historial unánime) ④ llega completo y es solo `⌘↵`.

**El botón dice el efecto, no la acción.** "Crear el gasto", no "Guardar". Cuando hay entidades nuevas: "Crear el gasto + 1 proveedor nuevo".

### 2.5 Pasos ③ y ④ en mobile — hojas, no split

El split de dos columnas no se traduce a 390px. **La metáfora cambia: el documento es el fondo, los campos son una hoja que sube.** Los dos pasos conceptuales se mantienen: la hoja de campos es ③ (revisar y seleccionar sobre la evidencia, con la vista documento full-bleed como sub-pantalla), y el registro depurado (④) es su propia pantalla antes de la confirmación (⑤).

```
┌─────────────────────┐   ┌─────────────────────┐   ┌─────────────────────┐
│ ←   EPE · Factura   │   │ ←   EPE · Factura   │   │ ←  Confirmar        │
│ ①─②─③  Campos       │   │                     │   │                     │
├─────────────────────┤   │   ┌─────────────┐   │   │  Vas a crear:       │
│                     │   │   │  ▓▓▓▓▓▓▓▓   │   │   │                     │
│   ┌─────────────┐   │   │   │  15/10/2025 │   │   │  GASTO              │
│   │  documento  │   │   │   └─────────────┘   │   │  EPE · $65.153,10   │
│   │  (tap=zoom) │   │   │                     │   │  Vto 15/10/2025     │
│   └─────────────┘   │   │  ← volver a campos  │   │  Luz y fuerza · A   │
│                     │   │                     │   │                     │
├─────────────────────┤   │  "Ver en el          │   │  ⓘ Ana Gómez       │
│ ▲ 1 por revisar  ⌃ │   │   documento" salta   │   │    hoy 14:32        │
│                     │   │   acá con la región  │   │                     │
│ ▲ Vencimiento       │   │   resaltada y vuelve │   │ [ ✓ Crear el gasto ]│
│   3 fechas posibles │   │   al campo.          │   │                     │
│   ┌─────┐┌────┐┌───┐│   │                     │   │  ⌫ Descartar        │
│   │15/10││25/9││27/││   │                     │   │                     │
│   └─────┘└────┘└───┘│   │                     │   │                     │
│   ⌕ ver en el doc   │   │                     │   │                     │
│                     │   │                     │   │                     │
│ ● Proveedor    EPE ✓│   │                     │   │                     │
│ ● Importe  $65.153 ✓│   │                     │   │                     │
│ ● Período  Feb-Abr ✓│   │                     │   │                     │
│                     │   │                     │   │                     │
│ [ Revisar y crear ] │   │                     │   │                     │
└─────────────────────┘   └─────────────────────┘   └─────────────────────┘
   hoja de campos            vista documento           confirmación
   (sube desde abajo)        (full bleed)              (resumen)
```

Reglas de mobile:
- **Stepper de cuatro pasos** (`Documento · Revisar · Registro · Confirmar`, mapeando ①③④⑤) para que nunca se pierda el contexto de dónde está.
- **La hoja de campos arranca a media altura** mostrando el contador de pendientes, y se expande al arrastrar. Las áreas verdes se colapsan a una línea; las ámbar vienen abiertas. El área `detalle` siempre arranca colapsada.
- **"Ver en el documento" es un botón por campo**, no un gesto. Abre el documento a pantalla completa con la región resaltada y un botón de volver que preserva el campo activo.
- **Los chips de candidatos son targets de 44px mínimo** y se envuelven en varias filas.
- **La cámara es entrada de primera clase**: el flujo más común en mobile es fotografiar un comprobante en la puerta del edificio.
- La confirmación es su propio paso, con el resumen de lo que se va a crear. En una pantalla chica, el botón de confirmar no puede compartir viewport con campos editables.

### 2.6 Paso ⑤ — Confirmar

El gate: **el botón está deshabilitado mientras haya un campo rojo** (falta un dato crítico), y el motivo se muestra al lado, no en un tooltip. Los ámbar no bloquean pero se cuentan: *"1 campo por revisar"*.

Al confirmar, en una transacción:
1. Se crean las entidades (el `Gasto`, y el `Proveedor` si era nuevo).
2. Se guarda el archivo original en `almacenamiento` y se crea el `Documento` vinculado.
3. Se sella la auditoría de §5.
4. **Confirmación con deshacer.** Toast con "Deshacer" durante 10 segundos, y `Gasto` recién creado accesible. Un `DELETE` inmediato es reversible; un asiento ya liquidado no.

---

## 3. Mapeo documento → entidad

### 3.1 El registry de destinos

Cada tipo de documento declara a qué entidades puede alimentar, qué campos requiere, y cuáles son críticos. **El registry es dato, no código**: agregar un tipo de documento nuevo no toca la mesa.

```ts
// Un destino del registry
{
  id: 'factura-servicio',
  etiqueta: 'Factura de servicio',
  detecta: { /* señales: CUIT de prestadora conocida, layout, palabras clave */ },
  crea: [
    { entidad: 'Gasto', principal: true },
    { entidad: 'Proveedor', siNoExiste: true },
    { entidad: 'Documento', siempre: true, tipo: 'FACTURA' },
  ],
  // Las áreas estructuran el documento: cada una agrupa sus campos y
  // corresponde a una región visual del comprobante (§3.4)
  areas: [
    { id: 'emisor', etiqueta: 'Quién factura', campos: [
      { name: 'proveedorId',  critico: true,  resuelve: 'porCuit' },
      { name: 'condicionIva', critico: false },
    ] },
    { id: 'comprobante', etiqueta: 'Comprobante', campos: [
      { name: 'fechaGasto',       critico: true,  formato: 'fecha' },
      { name: 'numeroComprobante', critico: false },
    ] },
    { id: 'periodo', etiqueta: 'Período y consumo', campos: [
      { name: 'periodo', critico: true, formato: 'periodo' },
    ] },
    { id: 'vencimientos', etiqueta: 'Vencimientos', estructura: 'cuotas', campos: [
      // estructura 'cuotas': plan 1..N (número, fecha, monto, + su variante con
      // recargo) que el humano confirma entero (§3.7)
      // estructura 'uno': un par (fecha, importe) que el humano elige entre candidatos
      { name: 'planVencimientos', critico: true },
    ] },
    { id: 'detalle', etiqueta: 'Detalle de facturación', colapsado: true, persistir: false, campos: [
      // pares label + valor: sin el label, el valor no se puede interpretar
      { name: 'conceptos', tipo: 'lista-de-pares' },
    ] },
    // campos sin región visual en el documento: los aporta el sistema
    { id: 'clasificacion', etiqueta: 'Clasificación', region: null, campos: [
      { name: 'rubroId',        critico: false, resuelve: 'porHistorialDelProveedor' },
      { name: 'categoria',      critico: false, default: 'A' },
      { name: 'cuotas',         critico: false, default: 1 },
      { name: 'comprobanteUrl', auto: true },
    ] },
  ],
}
```

### 3.2 Resolución de referencias — donde está la inteligencia real

Detectar el texto `30-54578816-7` es lo fácil. **Convertirlo en `proveedorId` es el trabajo.** Tres resolvers, en orden de confianza:

| Resolver | Cómo | Confianza |
|---|---|---|
| **`porCuit`** | El CUIT del documento contra `Proveedor.cuit` del edificio. Match exacto | **alta** — es una clave |
| **`porHistorialDelProveedor`** | "Las últimas 6 facturas de EPE en este edificio fueron al rubro *Luz y fuerza motriz*" | **alta** si es unánime, **media** si está dividido |
| **`porSimilitud`** | Fuzzy + embeddings (`PRD-05-06`) sobre razón social y concepto | **media** siempre — nunca alta, por definición |

**El historial del edificio es la señal más fuerte y la más subestimada.** A partir de la tercera factura del mismo prestador, la mesa acierta todos los campos y el administrador solo confirma. **La meta del producto: que el caso recurrente sea `⌘↵` y nada más.**

Cuando el CUIT no existe como proveedor, no se bloquea: se ofrece **crearlo con los datos del propio documento** (razón social, CUIT, domicilio, condición de IVA — los comprobantes AFIP los traen todos, verificado en `PRD-05-08 §6.5`) en línea, sin salir de la mesa.

### 3.3 Bandas de confianza

| Banda | Cuándo | UI | Bloquea |
|---|---|---|---|
| **● Alta** | Valor único, formato válido, resolver de clave, o coincide con el historial | Colapsado, check discreto | no |
| **▲ Media** | Varios candidatos, resolver por similitud, formato ambiguo, o valor fuera del rango histórico del edificio | Abierto y arriba, candidatos a la vista | no, pero se cuenta |
| **✕ Falta** | No extraído, o crítico en banda media sin confirmar | Rojo, con el motivo | **sí** |

**El porcentaje numérico existe en el `AuditLog`, no en la pantalla.** Es dato de auditoría y de medición de calidad del extractor, no información para decidir.

Una regla que sale del dominio: **un importe fuera del rango histórico del rubro en ese edificio baja a banda media aunque se haya leído con certeza.** Una factura de luz de $6M en un edificio que paga $600K se leyó bien y está mal — puede ser un error del prestador, y es exactamente lo que el administrador necesita ver antes de liquidar.

### 3.4 Áreas del comprobante

El registry no declara una lista plana de campos: declara **áreas**, cada una con sus campos anidados y su correspondencia con una región visual del comprobante. *Decisión (2026-08-05): las áreas se declaran **por tipo de documento** en el registry, y se refinan por emisor con el aprendizaje.*

La región de cada área se obtiene de tres fuentes, en orden de preferencia:

| Fuente | Cómo | Cuándo aplica |
|---|---|---|
| **Layout aprendido por emisor** | La primera factura confirmada de un emisor deja el fingerprint del layout: posiciones de los labels ancla y región de cada área. La siguiente del mismo emisor ya viene con las áreas resueltas | Desde la segunda factura del emisor |
| **Anclas declaradas en el registry** | Cada área declara labels ancla ("Fecha de Vencimiento", "Detalle de Facturación"); su región es la banda Y desde el ancla hasta el próximo. El prototipo (2026-08-05) demostró que hacen falta dos declaraciones más: **`bandaX`** (la banda Y sola se traga columnas laterales ajenas — la banda X de `PRD-05-08 §6.2` aplicada a nivel área) y **`fin`** (un label que cierra la última banda cuando la zona no llega al pie; sin él se come los cupones y bloques finales) | Primer contacto con un emisor |
| **Clustering geométrico** | Bandas Y separadas por gaps sobre las posiciones | Fallback: agrupa y muestra aunque no pueda nombrar |

Reglas de UI:

- **La unidad de confianza es el área.** Un área está ámbar si contiene al menos un campo ámbar. Las áreas ámbar van arriba; dentro de cada área los campos siguen el orden del documento, porque el salto de provenance tiene que tener sentido visual.
- **Hover en el área resalta su región completa** y atenúa el resto del documento: "todo esto es el vencimiento" se entiende de un vistazo.
- **Las áreas absorben la ambigüedad estructuralmente.** El área `vencimientos` contiene la lista de pares (fecha, importe, etiqueta); el humano elige un par, no una fecha suelta — elegir fecha sin su importe sería inconsistente. El área con total enmascarado (Personal) se resuelve con una regla de área: el cupón nunca gana contra el detalle.
- **El detalle son pares label + valor** *(decisión 2026-08-05: sin el label, el valor no se puede interpretar)*. El área `detalle` se muestra **colapsada por defecto** y no persiste como entidad: los pares quedan en `camposDetectados` del `Importacion` para consulta y reproceso.
- En mobile, cada área es una sección de la hoja de campos.

### 3.5 De campo detectado a registro

El sobre de extracción (`PRD-05-08 §8.2`) es **evidencia, no datos**: nada de `fields[]` toca una entidad directamente.

```
crudo (posiciones) → documento interpretado (áreas + campos + candidatos)
                   → resolución de referencias (strings → entidades)
                   → confirmación humana → una transacción que persiste
```

- **Solo persiste lo que el destino declara.** Todo lo extraído que no mapea a un campo del registry queda en `crudo` y en `camposDetectados`. La mesa no es un ETL; si mañana un dato del detalle se vuelve campo, se reprocesa desde `crudo` sin pedir el archivo de nuevo.
- **El campo de proveedor muestra una entidad, no un texto.** `porCuit` corre antes de renderizar la mesa: match → chip "ya existe ✓" y lo que persiste es `proveedorId`; sin match → chip "proveedor nuevo" que se expande en línea con los datos del propio documento (razón social, CUIT, domicilio, condición IVA) y se crea en la misma transacción del confirmar.
- **El confirmar re-valida en el servidor.** `POST /api/ingesta/:id/confirmar` recibe el payload final (valores máquina + ediciones humanas + referencias resueltas + proveedor nuevo si aplica), re-valida todo con el schema zod del destino — nunca confía en el cliente — y en una transacción crea las entidades + `Documento` + sella `Importacion` con `camposEditados` + `AuditLog`. Idempotente por `importacionId`: un doble click no duplica.
- **El loop de aprendizaje cierra las dos mitades.** `camposEditados` dice qué campos corrige el humano por emisor; el fingerprint de layout dice dónde está cada área en ese emisor. A la tercera factura del mismo prestador, áreas y campos vienen resueltos y el caso recurrente es `⌘↵`.

### 3.6 Acciones de entidad y qué campos avanzan

*Decisión (2026-08-05): las acciones de entidad son dinámicas según el estado detectado, nunca creación silenciosa.*

**El campo de proveedor tiene tres estados, cada uno con su acción:**

| Estado | Cómo se detecta | Acción ofrecida | Default |
|---|---|---|---|
| **Ya existe** | CUIT match exacto y los datos coinciden | Ninguna — chip ✓ con link al proveedor | — |
| **Existe pero el documento difiere** | CUIT match, pero razón social / domicilio / cond. IVA difieren | `Actualizar proveedor`, **opt-in**, con el diff a la vista (documento dice X, sistema dice Y) | **No actualizar** — el documento puede traer razón social abreviada o domicilio de planta |
| **No existe** | CUIT sin match | `Crear proveedor` con los datos del documento | **Preseleccionado**, desactivable |

**Los datos para crear el proveedor salen de la estrategia `label-valor`** *(decisión 2026-08-05)*: los comprobantes AFIP son formularios (`CUIT Nº:`, `Ing. Brutos:`, `IVA:`, `Fecha:`), y la regla es "label que termina en `:` → valor asociado", con dos variantes que el corpus impone: **valor a la derecha en la misma fila** (AFIP) y **valor debajo alineado por X** (Personal: `VENCIMIENTO:` apilado sobre `03/08/2026`). Es la cuarta estrategia de extracción del registry (junto a `pares`, `bloques` y los finders), con dos límites: (1) los campos críticos no se extraen con ella — siguen con los finders endurecidos y la verificación aritmética; y (2) **no opera sobre geometría degradada** — si las coordenadas del documento no son confiables (caso gas, `PRD-05-08 §6.8`), primero se reparan cruzando con pdf.js y recién después aplican las reglas espaciales.

**Por qué no crear siempre automáticamente y mostrar uno persistido:** un proveedor es dato maestro, no una transacción. Un CUIT mal leído auto-crearía un duplicado que rompe el historial del que viven los resolvers (§3.2) — el daño es silencioso y se propaga. La acción se decide en ③ y se ejecuta en la transacción de ⑤; mientras tanto, nada toca el maestro.

**Qué campos avanzan de ③ a ④ — selección por exclusión, no por inclusión:**

- Avanza **todo lo que el registry declara** para el destino. El humano desmarca ruido, no selecciona señal: seleccionar de cero es trabajo, desmarcar es revisión.
- Los **críticos no se pueden desmarcar**: si faltan o no se resolvieron, bloquean el avance a ④.
- Los **pares del detalle no avanzan** (`persistir: false`) — pero un par puede **promoverse** explícitamente a campo ("usar este total como monto"), que es la selección por inclusión donde sí tiene sentido.
- En estructura `uno`, elegir un candidato de `vencimientos` es obligatorio para avanzar si el campo es crítico: el par elegido alimenta `fechaVencimiento` + `monto` juntos. En estructura `cuotas` no hay elección: se confirma el plan completo (§3.7).

**Rubro y subrubro se resuelven en ④, no en ③** — son datos del sistema, no del documento (área `clasificacion`, `region: null`):

| Estado del historial | UI en ④ |
|---|---|
| Unánime (las últimas N del proveedor, mismo rubro) | Precargado con ✓ y la evidencia ("últimas 6 de EPE") |
| Dividido | Chips con los rubros usados y su frecuencia — ámbar |
| Sin historial (proveedor nuevo) | Select vacío, ámbar, con búsqueda |

El detalle puede sugerir subrubro en el futuro (C.A.P. → *Alumbrado público*), cruzando los labels de los pares contra un vocabulario de subrubros. Anotado, no comprometido.

**La selección genera precedente** *(decisión 2026-08-05)*: lo que el humano desmarca, promueve o elige para un tipo de comprobante queda como **preselección para la próxima carga del mismo tipo** (y del mismo emisor, cuando aplica). Si en la última factura de servicio desmarcaste "número de comprobante", la próxima ya viene desmarcado; si elegiste "Cuota 1, sin recargo" tres veces seguidas, el cuarto vencimiento viene preseleccionado con esa etiqueta. La inteligencia se acumula **como default visible y revertible, nunca como automatismo**: la preselección muestra su origen ("preseleccionado por tu carga del 3/8") y se revierte con un click. Es el mismo loop del layout fingerprint (§3.4) y de `camposEditados` (§3.5) aplicado a la selección — y corre la misma advertencia del §9: si la tasa de cambios sobre la preselección cae a cero de golpe, no mejoró el sistema, dejaron de mirar.

### 3.7 Planes de vencimiento: cuotas con recargo

*Decisión (2026-08-05): según el tipo de comprobante, el área `vencimientos` tiene estructura `uno` (elección entre candidatos) o `cuotas` (plan 1..N que se confirma entero).*

El prototipo lo dejó en evidencia: los "4 candidatos" de la factura EPE **no son ambigüedad, son estructura** — 2 cuotas, cada una con su vencimiento y su variante con recargo:

| Cuota | Vencimiento | Monto | Venc. con recargo | Monto con recargo |
|---|---|---|---|---|
| 1 | 15/09/2025 | $65.153,11 | 25/09/2025 | $65.744,38 |
| 2 | 15/10/2025 | $65.153,10 | 27/10/2025 | $65.744,37 |

Registrar una sola fecha sería perder información del comprobante. Con estructura `cuotas`:

- **La mesa extrae el plan completo** (número de cuota, fecha, monto, fecha de recargo, monto con recargo) y lo muestra como **tabla para confirmar**, no como chips para elegir uno. El gate del paso ③ es "confirmá las N cuotas", no "elegí una".
- **Verificación aritmética obligatoria y gratis:** `Σ montos del plan = total del comprobante` (65.153,11 + 65.153,10 = 130.306,21 = el TOTAL del detalle de esta misma factura). Si no cierra, el plan baja a ámbar con la diferencia a la vista. Es la misma verificación que `PRD-05-08 §6.2` hizo a mano contra Córdoba, ahora como regla del producto — y coherente con el invariante de S3-19 (`Σ GastoCuota.monto = Gasto.monto`).
- La estructura `uno` queda para la ambigüedad genuina (el total enmascarado de Personal, fechas candidatas en un comprobante de cuota única).

**Persistencia — propuesta a formalizar en S5-A.** El `Gasto` sigue siendo la factura (`monto` = total del comprobante, reconcilia con él). El plan va a una tabla 1..N nueva, `GastoVencimiento` (número, fechaVencimiento, monto, fechaVencimientoRecargo?, montoConRecargo?, estado). **No sobrecargar `GastoCuota`:** esa tabla es imputación contable por período (S3-19) y su semántica es otra — el recargo afecta la obligación de pago, no la imputación, y su constraint de unicidad por período no tolera dos obligaciones del mismo gasto en el mismo período.

**Flujo futuro, anotado y no comprometido:** si se paga fuera de fecha, el recargo ajusta el monto de **ese vencimiento en particular** (y el total del gasto — ahí habrá que revisar el invariante de S3-19: ¿el recargo engorda el gasto o es un gasto aparte del mismo proveedor? Decidirlo con el motor de liquidación, no en la mesa).

---

## 4. Gates de control

Cuatro, y ninguno es un modal de confirmación genérico.

| Gate | Dónde | Qué frena |
|---|---|---|
| **Duplicado** | En el drop, antes de procesar | Cargar dos veces la misma factura. Hash del archivo |
| **Campo crítico** | Deshabilita el confirmar | Insertar sin importe, sin fecha o sin proveedor |
| **Fuera de rango** | Baja el campo a ámbar con el rango histórico a la vista | Un importe leído bien que está mal |
| **Período cerrado** | Bloquea con el motivo | Imputar un gasto a un período ya liquidado. Requiere elegir otro período o reabrir |

---

## 5. Auditoría

El modelo `AuditLog` ya existe con `datosAnteriores` / `datosNuevos` / `diff` / `usuarioId` / `ipAddress` / `userAgent`. Falta el eslabón de la ingesta: **quién subió, qué detectó la máquina, qué corrigió el humano, y quién confirmó.**

```ts
model Importacion {
  id, organizacionId, edificioId,
  // el archivo
  documentoId, hashArchivo, formatoDetectado, tamaño,
  // la máquina
  motor,            // 'pdf-inspector' | 'anydoc' | 'ocr-service'
  capa,             // '1a' | '1b' | '2'
  rutaExtraccion,   // 'markdown' | 'plain-text' | 'positions' | 'grid' | 'vlm'
  destinoDetectado, // id del registry
  layoutFingerprint, // posiciones de labels ancla + región por área — alimenta §3.4
  camposDetectados, // Json: [{name, value, confidence, provenance}] + pares label+valor del detalle
  crudo,            // Json: markdown/texto/posiciones — para reproceso
  // el humano
  subidoPor, subidoAt, origenUpload,   // 'archivo'|'camara'|'portapapeles'|'email'
  confirmadoPor, confirmadoAt,
  camposEditados,   // Json: diff campo por campo — máquina vs humano
  estado,           // 'borrador'|'confirmada'|'descartada'
  entidadesCreadas, // Json: [{entidad, id}]
  motivoDescarte,
}
```

**`camposEditados` es el activo más valioso de todo el diseño.** Es la medición continua de la calidad del extractor en producción: qué campo corrige el humano, en qué tipo de documento, de qué emisor. Con eso se sabe dónde mejorar el mapeo sin adivinar, y se cierra el loop que `PRD-05-08 §6` abrió con un corpus de 20 documentos.

**Separar `subidoPor` de `confirmadoPor` no es burocracia:** habilita que un asistente cargue y el administrador matriculado confirme, que es cómo trabajan los estudios de administración reales. Y para la Ley 941, el original queda conservado y el preview es reproducible desde `crudo` + `camposDetectados`.

---

## 6. Dónde más se usa esta mesa

**La respuesta corta: en once workflows, y gastos es solo el más frecuente.** Todo lo que hoy es un formulario con campos que alguien copia de un papel es un candidato.

| # | Workflow | Documento | Entidades que alimenta | Módulo | Capa | Prioridad |
|---|---|---|---|---|---|---|
| 1 | **Alta de gasto con comprobante** | Factura de servicio, comprobante AFIP | `Gasto` + `GastoCuota` + `Proveedor` + `Documento` | `PRD-04-02` | 1a | **el caso base** |
| 2 | **Alta de proveedor desde su factura** | Comprobante AFIP | `Proveedor` (CUIT, razón social, domicilio, cond. IVA) | `PRD-04-02` | 1a | alta — sale gratis con el #1 |
| 3 | **Migración de cartera** | Liquidación de otro administrador | `Edificio` + `Unidad` + `EsquemaRepartoUnidad` + coeficientes | `PRD-04-07` | 1a + posiciones | **el moat** |
| 4 | **Conciliación de cobros** | Comprobante de transferencia, extracto bancario CSV | `Cobro` + match contra `Recibo` | `PRD-04-04` | 2 (foto) / 1b (CSV) | alta |
| 5 | **Pago desde el portal** | El residente sube su comprobante | `Cobro` en estado *a confirmar* | `PRD-04-05` | 2 | alta — es el residente, no el admin |
| 6 | **Personal del edificio** | Recibo de sueldo, F.931, cargas sociales | `Gasto` + legajo del encargado | `PRD-04-09` | 1a | media |
| 7 | **Presupuesto de proveedor** | Presupuesto en PDF o foto | `Ticket` adjunto → `Gasto` al aprobarse | `PRD-04-06` | 1a / 2 | media |
| 8 | **Incidencia con foto** | Foto de la rotura | `Ticket` + `Documento` | `PRD-04-06` | 2 | media |
| 9 | **Onboarding del edificio** | Reglamento de copropiedad | `Unidad` + coeficientes + `Edificio` | `PRD-04-01`, `PRD-03-02` | 1a / 2 | media |
| 10 | **Base documental para RAG** | Actas de asamblea, reglamentos | `Documento` + `embedding` | `PRD-03-04`, `PRD-05-06` | 1a / 2 | media |
| 11 | **Seguros y contratos con vencimiento** | Póliza, contrato de servicio | `Documento` + alerta de vencimiento | `PRD-04-02` | 1a | baja |

**Dos observaciones que cambian el orden de implementación:**

- **El #5 rompe el supuesto de que la mesa es del administrador.** El residente que sube su comprobante de pago es un usuario distinto, con menos permisos y menos contexto, casi siempre en mobile. La mesa tiene que soportar un modo reducido: menos campos, sin creación de entidades nuevas, y el resultado va a una bandeja de confirmación del administrador en vez de insertarse. **Diseñarlo desde el principio es barato; retrofitearlo no.**
- **El #3 y el #9 son cargas de estructura, no de transacciones.** Alimentan decenas de filas (unidades, coeficientes) en vez de una entidad. La mesa necesita un **modo tabla** además del modo formulario: la grilla editable con la columna de confianza por fila. Es la variante que `PRD-04-07 §5.1` ya dibujaba, y es donde `toDocument()` de anydoc y la reconstrucción por coordenadas de `PRD-05-08 §6.2` rinden de verdad.

---

## 7. Plan e2e

Cinco slices. **El orden está elegido para que el primer valor entregado sea el caso más frecuente**, y para que la superficie reutilizable exista antes de que haya tres implementaciones divergentes.

### S5-A · Cimientos de ingesta (backend)

> **Estado (2026-08-05): completo salvo A10 al 100%.** Hecho: A1, A2, A3, A4, A5, A6, A7, A8, A9, A10 (parcial: 5 fixtures del corpus, no 20). Desviaciones del contrato original, siguiendo la convención del proyecto: el upload es `POST /api/edificios/:id/ingesta/documentos` (la importación es de UN edificio, igual que el gasto) y el procesamiento es **sincrónico** — la capa 1 resuelve en <30ms, la cola queda solo para capa 2. La extracción vive en `services/docproc/` (agnóstico, §10.1) y la integración en `services/ingesta/` (registry de destinos + resolvers) y `routes/ingesta.routes.js`; el sobre normalizado se persiste entero en `Importacion.crudo`. Endpoints: upload + gate de duplicados, `GET /api/ingesta/:id` (+ sobre), `GET /:id/sugerencias` (porCuit + historial) y `POST /:id/confirmar` (transaccional: Proveedor en línea con dedup por CUIT + Gasto + Documento + sello + AuditLog, idempotente por estado). Suites: `tests/ingesta.test.js` (9) + `tests/ingesta-confirmar.test.js` (8), todas verdes.

| # | Tarea | Entrega |
|---|---|---|
| A1 | Ruta de upload con `multer`, límite de tamaño, sniffing por magic bytes | `POST /api/ingesta/documentos` |
| A2 | Adaptador de capa 1: `pdf-inspector` 1.12.0 + `anydoc` 0.1.2 in-process, con los tres escalones de `PRD-05-08 §6.5` | `services/ingesta/extractor.js` |
| A3 | Sobre de resultado de `PRD-05-08 §8.2` con `provenance` por campo | contrato estable |
| A4 | Modelo `Importacion` + migración Prisma | tabla + índices |
| A5 | Hash del archivo y detección de duplicados por edificio | gate #1 |
| A6 | Registry de destinos como dato, con el primer destino: `factura-servicio` | `services/ingesta/registry/` |
| A7 | Resolvers `porCuit` y `porHistorialDelProveedor` | la inteligencia de §3.2 |
| A8 | `POST /api/ingesta/:id/confirmar` transaccional + `AuditLog` + `Documento` | inserción sellada |
| A9 | Política Cerbos del recurso `importacion` (subir ≠ confirmar) | `PRD-05-04` |
| A10 | Tests de API del slice, incluyendo el corpus de 20 PDFs como fixtures | el corpus se vuelve regresión |

> **A10 es el que sostiene todo lo demás.** Los 20 documentos reales validados en `PRD-05-08 §6` pasan a ser el set de regresión del extractor. Sin eso, cada bump de versión es un salto de fe.

### S5-B · La mesa (frontend, desktop)

> **Estado (2026-08-05): primer incremento funcional e2e.** `/ingesta` (ruta protegida, pantalla completa fuera del layout) camina el flujo completo contra la API real: Paso 1 con drop zone real (drag-drop, selector, portapapeles), cola con estados y gate de duplicados visible; Paso 2 renderiza el archivo local con pdf.js y el sobre del servidor (plan de cuotas, verificación aritmética, degradación declarada); Paso 3 consume `GET /:id/sugerencias` (acción del proveedor + rubro por historial reales) y precarga el alta en línea con label-valor; Paso 4 confirma contra `POST /:id/confirmar` y el deshacer de 10s es un `DELETE` real del gasto. E2E verificado con Playwright: EPE → gasto $130.306,21 creado + proveedor nuevo + auditoría sellada. **(2026-08-06) Visor multi-página:** Paso 2 carga las páginas on-demand con pdf.js (cacheadas), navega ‹ › con overlay filtrado por página — cualquier ítem de cualquier página es clickeable para asignar — y el banner de degradación y las bandas de área quedan acotados a la página 1 (se miden/computan ahí). E2E: `e2e/ingesta-multipagina.spec.js` con gas.pdf (2 páginas, degradación declarada). **(2026-08-06) Binding gasto↔comprobante:** el confirm vincula el `Documento` al `Gasto` (FK), el tab Gastos abre el form de edición con click en la fila y el comprobante se abre inline desde el form (`GET /api/documentos/:id/archivo`). Pendiente del slice: el modo tabla (S6-A). **(2026-08-06) B10 — atajos:** `Enter` acepta el valor detectado (resuelve el gate de ②) y avanza, `⌘↵` avanza de paso (en ⑤ crea el gasto), `←`/`→` cambian de documento de la cola; nunca mientras se tipea. E2E: `e2e/ingesta-atajos.spec.js`. **(2026-08-06) B8 — alta de proveedor como panel completo:** el Paso ④ muestra el panel "Proveedor nuevo — se crea al confirmar" con todos los campos persistibles (razón social, CUIT, condición IVA como select de códigos canónicos precargado del documento, email, teléfono, dirección) y el texto crudo del documento a la vista para contrastar. Queda de §3.6 el estado "existe pero difiere → actualizar, opt-in con diff" — no comprometido. **(2026-08-11) Deshacer correcto:** `POST /api/ingesta/:id/deshacer` borra el gasto Y reabre la importación a `borrador` — antes quedaba `confirmada` y re-confirmar moría en 409; 409 si el gasto ya está en una liquidación aprobada. **(2026-08-11) Reparo de coordenadas con pdf.js (PRD-05-08 §6.8 opción c):** la degradación por ítem (gas, 51% fuera de página) se repara en el backend cruzando con `getTextContent` — residual 14%, degradación levantada, el overlay vuelve para gas (495 rects en el e2e). **(2026-08-06) Extracción rica del proveedor (§3.6):** el label-valor AFIP trae ahora dirección completa (la variante `derecha` concatena hasta el próximo label y suma la continuación alineada por X de la línea de abajo — el domicilio de INISOFT es de dos líneas), email y teléfono también en los genéricos, y el Paso ④ precarga dirección + teléfono (antes invisible) y muestra la condición frente al IVA del documento. Suite 314/314; e2e `e2e/ingesta-proveedor.spec.js`. La condición IVA se persiste NORMALIZADA (2026-08-06): `Proveedor.condicionIva` con códigos AFIP canónicos (`responsable_inscripto`, `responsable_no_inscripto`, `monotributo`, `exento`, `no_responsable`, `consumidor_final`) — el documento la escribe de mil formas, el código es canónico; forma desconocida → `null`, nunca se inventa (§8.3). Expuesta en el ABM de proveedores (select + columna). **(2026-08-06) B7 — cola paralela real:** la cola vive en el wizard (antes se perdía al salir del paso ① — quedaba en el estado local de `Paso1Cola`, que se desmontaba): los archivos se suben en paralelo apenas se sueltan, el header muestra "N de M ⌄" para cambiar de documento sin volver a la lista (§2.3), el estado del wizard se preserva por documento, y tras confirmar el paso ⑤ va directo al siguiente de la cola. E2E: `e2e/ingesta-cola.spec.js` (dos archivos, cola persistente, nav por dropdown).

| # | Tarea | Entrega |
|---|---|---|
| B1 | `<MesaDeIngesta>` en ruta propia a pantalla completa, sin el layout de la app | el lienzo |
| B2 | `<VisorDocumento>`: render de PDF, paginado, zoom, capa de resaltado por coordenadas | la mitad izquierda |
| B3 | `<PanelCampos>` sobre `react-hook-form` + zod, campos ordenados por banda | la mitad derecha |
| B4 | **Resaltado bidireccional** campo ↔ región | el principio 2 |
| B5 | `<ChipsCandidatos>` con explicación por candidato | el principio 4 |
| B6 | Gates visuales: crítico, fuera de rango, período cerrado | §4 |
| B7 | Drop zone con múltiples archivos, pegado del portapapeles, y cola lateral | paso ① |
| B8 | Creación de proveedor en línea desde los datos del documento | no salir de la mesa |
| B9 | Confirmación con deshacer de 10s | paso ⑤ |
| B10 | Atajos de teclado | el usuario diario |
| B11 | Paso ④: pantalla de registro depurado con clasificación (rubro/subrubro por historial) | §2.4, §3.6 |

> **B2 y B4 eran el riesgo técnico del slice — prototipados y validados (2026-08-05).** El resaltado cae exacto a 75/150/200% de zoom y el bidireccional campo↔región funciona, mapeando con `viewport.convertToViewportRectangle()` de pdf.js (resuelve origen, rotación y scale en una llamada; `extractTextWithPositions` devuelve espacio PDF nativo: origen abajo-izquierda, Y hacia arriba, `y` = borde inferior del bounding box). Recomendación del prototipo: divs overlay, un rect por ítem. **Salvedades abiertas:** pdf-inspector devuelve `width=0` en algunos PDFs y, en otros (gas), **coordenadas directamente degradadas por ítem** (334/495 fuera de página; el texto y los valores salen correctos) — la mesa detecta la degradación (>20% fuera de página) y la declara, y el fix de fondo es cruzar con `getTextContent` de pdf.js (ver `PRD-05-08 §6.8`). Decidir antes de S5-B. Prototipo en `frontend/src/pages/PrototipoIngestaPage.jsx` (ruta `/prototipo/ingesta`).

### S5-C · Mobile

| # | Tarea | Entrega |
|---|---|---|
| C1 | Stepper de cuatro pasos con estado preservado | §2.5 |
| C2 | Hoja de campos arrastrable, con verdes colapsados | la metáfora de mobile |
| C3 | Vista documento a pantalla completa con salto a la región y vuelta al campo | "ver en el documento" |
| C4 | Entrada por cámara | el flujo real en la puerta del edificio |
| C5 | Targets de 44px, chips envueltos, sin hover como único camino | accesibilidad táctil |
| C6 | Paso de confirmación con resumen | §2.6 |

### S5-D · Auditoría y medición

| # | Tarea | Entrega |
|---|---|---|
| D1 | Sellado de `subidoPor` / `confirmadoPor` / `origenUpload` | §5 |
| D2 | `camposEditados`: diff máquina vs humano por campo | el activo de §5 |
| D3 | Reabrir una importación histórica y ver el preview original desde `crudo` | Ley 941 |
| D4 | Panel de calidad del extractor: tasa de corrección por campo, tipo y emisor | cierra el loop de `PRD-05-08 §6` |

### S6 · Segundos destinos

Recién con la mesa en producción y con datos de `camposEditados`:

- **S6-A** — modo tabla para migración de cartera (#3): grilla editable, confianza por fila, reconstrucción por coordenadas.
- **S6-B** — modo reducido para el residente (#5): menos campos, sin creación de entidades, salida a bandeja de confirmación.
- **S6-C** — conciliación de cobros (#4): requiere la capa 2 viva para las fotos de transferencia.

> **S6-C está bloqueado por `PRD-05-08 §6.6`:** el OCR Service es un scaffold de 46 líneas, `POST /parse` devuelve 501 y el healthcheck da verde con `model_loaded: false`. **Todo lo que dependa de la capa 2 (los workflows #4, #5, #8 y las fotos en general) está bloqueado hasta que se implemente.** Los slices S5-A a S5-D no lo necesitan: viven enteros en capa 1.

### 7.1 Criterios de aceptación del e2e

1. Un administrador suelta las 4 facturas de servicio del corpus y crea los 4 gastos **sin escribir un solo campo a mano** (todos los proveedores ya existen y el historial resuelve los rubros).
2. La misma factura soltada dos veces **avisa antes de procesar**.
3. Un comprobante AFIP de un proveedor nuevo **crea el proveedor con CUIT, razón social y domicilio del documento**, sin salir de la mesa.
4. En la factura de EPE, las tres fechas de vencimiento **se muestran como candidatos** y ninguna se elige sola.
5. En el resumen de Personal, el total enmascarado (`$ **********`) **no se carga**: se ofrece el del detalle.
6. Un importe fuera del rango histórico del rubro **baja a ámbar** y muestra el rango.
7. El PDF de Claro que rompe el Markdown **cae a texto plano y llega a la mesa**, no a un error.
8. Un JPEG **no muestra un error de formato**: dice que necesita OCR y, si la capa 2 no está, ofrece carga manual asistida (`PRD-05-08 §8.1`, `unsupported_format`).
9. En 390px de ancho, el flujo completo se puede hacer **con una sola mano**.
10. Toda inserción deja `subidoPor`, `confirmadoPor` y el diff de campos editados.

---

## 8. Decisiones de diseño clave

| Decisión | Elección | Justificación |
|---|---|---|
| **Superficie** | Una mesa reutilizable con registry de destinos | Once workflows (§6); tres implementaciones divergentes serían tres deudas |
| **Workflow** | Dos pasos: revisar el documento (③) → depurar el registro (④) | ③ piensa "qué dice el papel", ④ piensa "qué va a quedar"; mezclarlos pone rubro a competir con candidatos (§2.3, §2.4) |
| **Acciones de entidad** | Dinámicas por estado detectado, nunca creación silenciosa | Un proveedor duplicado por CUIT mal leído rompe el historial del que viven los resolvers (§3.6) |
| **Selección de campos** | Por exclusión: avanza todo lo declarado, el humano desmarca | Seleccionar de cero es trabajo; desmarcar es revisión (§3.6) |
| **Rubro/subrubro** | Se resuelve en ④, por historial del proveedor | Es dato del sistema, no del documento (§3.6) |
| **Preselección** | La selección genera precedente por tipo de comprobante y emisor | La inteligencia se acumula como default visible y revertible, nunca como automatismo (§3.6) |
| **Vencimientos** | Estructura por tipo: `uno` (elección) o `cuotas` (plan 1..N que se confirma) | Los 4 valores de EPE son estructura, no ambigüedad; y Σ plan = total del comprobante se verifica gratis (§3.7) |
| **Preview** | Obligatorio, sin modo experto que lo saltee | `PRD-04-07 §7` ya lo decidió; §1 lo refuerza con los fallos medidos |
| **Confianza al usuario** | Bandas, no porcentajes | Un número invita a negociar el umbral (§3.3) |
| **Agrupación de campos** | Áreas declaradas por tipo de documento, refinadas por emisor | El comprobante se lee por zonas; la ambigüedad es estructural (§3.4) |
| **Detalle de facturación** | Pares label + valor, área colapsada por defecto, no persiste como entidad | Sin el label el valor no se interpreta; persistirlo todo sería un ETL (§3.4, §3.5) |
| **Persistencia** | Solo lo que el destino declara; el resto queda en `crudo` | El sobre de extracción es evidencia, no datos (§3.5) |
| **Provenance** | Obligatorio por campo, y **visual** | Es lo que hace que revisar sea distinto de confiar (§1, principio 2) |
| **Ambigüedad** | Candidatos a la vista, elige el humano | EPE y Personal lo exigen (`PRD-05-08 §8.3` regla 4) |
| **Mobile** | Hojas + stepper, no el split reducido | El split de dos columnas no funciona en 390px (§2.5) |
| **Layout** | Pantalla completa, fuera del layout de la app | La revisión necesita el documento grande |
| **Auditoría** | `subidoPor` ≠ `confirmadoPor` | Cómo trabajan los estudios reales (§5) |
| **Medición** | `camposEditados` como diff máquina vs humano | Cierra el loop de calidad del extractor (§5) |
| **Deshacer** | 10s en lugar de un modal de confirmación | Un `DELETE` inmediato es reversible; un modal más solo agrega fricción |
| **Duplicados** | Hash en el drop, antes de procesar | El error más frecuente y más caro de la carga manual |
| **Formato no soportado** | Extracción parcial + carga manual asistida | `PRD-05-08 §8`: nunca "archivo inválido" |
| **Orden de slices** | Capa 1 primero, capa 2 después | Los workflows #1, #2, #3 no necesitan GPU; #4, #5, #8 están bloqueados por §6.6 |
| **Frontera del servicio** | Procesador de documentos agnóstico + integración ConsorcIA por JSON normalizado | La extracción no sabe de gastos; la clasificación no sabe de PDFs (§10.1) |
| **Tipologías nuevas** | El entrenamiento es la confirmación, dentro del flow de upload | No hay proceso aparte: finders agnósticos + modo "tipo nuevo" + aprendizaje estructural sin valores (§10.2, §10.3) |
| **Rol del LLM** | Maestro de arranque, no motor | Propone en tipologías nuevas con provenance; el runtime y el aprendizaje son determinísticos (§10.4) |

---

## 9. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| **El resaltado por coordenadas no cae exacto** | ~~Alto~~ **Resuelto** (2026-08-05) | Prototipo B2+B4 validado visualmente: `viewport.convertToViewportRectangle` cae exacto a 75/150/200% de zoom, bidireccional funcionando. Salvedad: `width=0` dependiente del PDF (`PRD-05-08 §6.8`), decidir fix antes de S5-B |
| **La capa 2 no existe** | Alto para #4, #5, #8 | Explícito en el plan: S5 completo vive en capa 1. `PRD-05-08 §6.6` |
| **Formularios divergentes por módulo** | Medio — la mesa se fragmenta | Registry como dato desde el primer destino, no después del tercero |
| **El administrador aprende a confirmar sin mirar** | Alto y silencioso | `camposEditados` lo detecta: si la tasa de corrección cae a cero de golpe, no mejoró el extractor — dejaron de revisar |
| **Ruta 1b sin validar contra material real** | Medio | `PRD-05-08 §9`: falta un `.xlsx` y un `.docx` reales antes de S6-A |

---

## 10. El procesador de documentos agnóstico y las tipologías nuevas

*Decisión de arquitectura (2026-08-05): la extracción y normalización de documentos es un **servicio agnóstico de ConsorcIA**; la integración con el dominio (clasificación, resolvers, entidades) consume su salida. El prototipo ya dibujó esa línea de facto: los finders (`buscarTotalComprobante`, `vencimientoUnico`) funcionaron en los 5 emisores del corpus sin configuración por emisor — `pares.js` es agnóstico, `registry.js` es conocimiento sembrado.*

### 10.1 La frontera

| Capa | Responsabilidad | No sabe de |
|---|---|---|
| **Procesador de documentos** (agnóstico) | Sniffing, capa 1a/1b/2, estrategias de extracción (pares, bloques, finders, label-valor), áreas por anclas, fingerprint de layout, detección de degradación, base de conocimiento de emisores y layouts, **aprendizaje de tipologías nuevas** | `Gasto`, rubros, proveedores, edificios, Cerbos, liquidaciones |
| **Integración ConsorcIA** | Registry de destinos (qué crea cada tipología), resolvers (`porCuit`, `porHistorialDelProveedor`), clasificación (rubro/subrubro/categoría — la sección "lo aporta el sistema"), gates de dominio (período cerrado, fuera de rango), la transacción de confirmación | Cómo se leyó el documento |

**El contrato es un JSON normalizado** — la evolución del sobre de `PRD-05-08 §8.2`:

```ts
{
  documento: { hash, formato, paginas, motor, capa, rutaExtraccion,
               degradacion: null | { tipo, detalle } },        // §6.8: se declara, no se esconde
  tipologia: {
    esNueva: boolean,
    emisor: { id?, nombre?, cuit? } | null,                   // por KB de emisores, no por ConsorcIA
    fingerprint,                                              // labels ancla + posiciones, sin valores
    confianzaTipologia: 'alta' | 'media' | 'baja',
  },
  estructura: {
    areas: [{ id, etiqueta, region, campos: [{ nombre, valor, provenance, estrategia }] }],
    pares: [{ label, valor, provenance }],
    plan: null | [{ numero, fecha, monto, fechaRecargo, montoRecargo, provenance }],
    verificaciones: [{ regla: 'plan=total', cierra, diferencia }],
  },
  campos: [{ nombre, valor, confianza, provenance, estrategia, origen: 'maquina' }],
  crudo: { markdown?, text?, positions? },                    // siempre, para reproceso
}
```

Los pasos ①②③ viven del lado del servicio; el paso ④ (Depurar) es la integración — la mesa compone el JSON del servicio con la resolución de ConsorcIA (el CUIT extraído → `proveedorId`, el historial → rubro). El paso ⑤ es ConsorcIA puro.

**Físicamente arranca como módulo acotado** (`services/docproc/` con esta API), no como microservicio: la capa 1 corre in-process por napi y no hay segundo consumidor todavía. El contrato es lo que hay que defender; el deploy se separa cuando otro producto lo necesite.

### 10.2 Qué pasa cuando entra una tipología desconocida

El paso ② (Reconocer) se vuelve de tres caminos, todos rápidos y todos con salida visible:

1. **Emisor conocido** (fingerprint o CUIT en la KB): el camino actual. Sub-30ms, mesa preconfigurada.
2. **Tipología nueva pero campos críticos detectables**: los finders agnósticos (total, vencimiento) + label-valor (CUITs, fechas) + clustering geométrico para áreas sin nombre. La mesa abre en **modo "tipo nuevo"**: banner "Documento nuevo — aprendemos de tu revisión", menos estructura, click-to-assign como gesto principal. **El usuario hace el 20% del trabajo esta vez; el sistema hace el 100% la próxima.** La tipología se sugiere por señales estructurales sin emisor conocido — la familia AFIP/ARCA se reconoce por sus marcas legales (CAE, condición frente al IVA, punto de venta) y precarga el alta del proveedor por label-valor genérico. *Validado (2026-08-05) con una factura AFIP estándar fuera de la KB: razón social, CUIT, condición IVA, fecha de emisión, vencimiento de pago e importe total extraídos sin configuración.*
3. **Nada extraíble con confianza**: `manual_review_required` con carga manual asistida (`PRD-05-08 §8.1`), y opcionalmente la propuesta del LLM (§10.4).

Ningún camino termina en "formato no soportado" ni en una pantalla de entrenamiento separada: **el entrenamiento es el propio flow de upload** — el humano no sale de la mesa para enseñarle al sistema.

### 10.3 El entrenamiento es la confirmación

> **Estado (2026-08-06): implementado.** Cada confirm aprende dentro de la misma transacción sellada: fingerprint del layout (labels estructurales + posiciones cuantizadas, **sin valores**), anclas por campo (máquina confirmada / click / corrección / campos semánticos del gasto localizados en el documento), identidad del emisor (CUIT ↔ nombre ↔ fingerprint) y resultado de verificaciones. Modelo `EmisorAprendido` (por organización); la lógica es pura en `services/docproc/kb.js` y la persistencia en `services/ingesta/kb.js`. En el upload, la KB reconoce por **CUIT en el texto** (salva los docs en fallback plain-text, que no tienen posiciones — validado con claro.pdf) o por **fingerprint** (similitud ≥ 0.6), y las anclas se re-juegan como campos con `estrategia: 'kb'` y confianza media — el humano revisa siempre (quedan en `partial`). El segundo documento de una tipología ya viene preconfigurado (validado e2e con INISOFT y con una tipología nueva sin posiciones). Suite: `tests/ingesta-kb.test.js` (6), total backend 313/313.

No hay proceso de entrenamiento aparte: **cada confirmación es un evento de aprendizaje.** Al confirmar, el servicio persiste (además de lo de §5):

| Se aprende | De dónde | Para qué |
|---|---|---|
| **Fingerprint del layout** | Labels ancla + posiciones del documento | Reconocer la próxima del mismo emisor (§3.4) |
| **Anclas aprendidas** | Cada campo que el humano asignó por click o corrigió → label + coordenada | Convertir asignaciones manuales en extracción automática |
| **Estrategia ganadora por área** | Qué estrategia produjo el valor confirmado (`pares`/`bloques`/`label-valor`/finder) | No volver a probar estrategias que fallaron |
| **Identidad del emisor** | CUIT ↔ nombre ↔ fingerprint | Detección futura y resolución de referencias |
| **Resultado de verificaciones** | ¿El plan cerró contra el total? | Calidad por emisor, y la señal de §9 (dejaron de mirar) |

**No se guardan valores, solo estructura** (labels, posiciones, regexes que funcionaron). Esto es lo que hace pensable compartir la base de conocimiento entre organizaciones — la factura de EPE tiene el mismo layout para todos — sin filtrar datos de nadie. *Decisión abierta: la KB arranca por organización; el compartido global de fingerprints estructurales se evalúa con revisión de privacidad (Ley 25.326) cuando haya volumen.*

### 10.4 El rol del LLM: maestro de arranque, no motor

El stack ya tiene Nemotron (`PRD-01-01 §6`). Su rol acá es **acelerar el primer documento de una tipología**: sobre el Markdown o las filas reconstruidas de un tipo nuevo, propone tipología, áreas y campos candidatos — **siempre como propuesta con provenance que el humano confirma o corrige**, nunca como decisión silenciosa. Las confirmaciones se vuelven reglas determinísticas; los documentos siguientes no tocan el LLM. Coherente con el Principio Rector: el LLM propone estructura, el motor determinístico extrae valores, el humano confirma, el sistema aprende en determinístico.

---

*Documento relacionado:* [[PRD-05-08 pdf-inspector]]
*Documento relacionado:* [[PRD-04-07 Importación Inteligente]]
*Documento relacionado:* [[PRD-04-02 Gestor de Gastos]]
*Documento relacionado:* [[PRD-04-04 Cobranzas]]
*Documento relacionado:* [[PRD-04-05 Portal del Residente]]
*Documento relacionado:* [[PRD-05-05 OCR Service]]
*Documento relacionado:* [[PRD-05-04 Cerbos RBAC]]
