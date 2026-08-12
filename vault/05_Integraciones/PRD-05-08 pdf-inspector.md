---
title: "PRD-05-08: Ingesta documental determinística (pdf-inspector + anydoc, capa 1)"
description: "Análisis y adopción de pdf-inspector y anydoc como capa 1 de la ingesta documental: clasificación, extracción determinística en CPU, normalización de formatos office y ruteo por página hacia el OCR Service. Complementa, no reemplaza, a Unlimited-OCR. Incluye la validación medida sobre corpus argentino real y la política de extracción parcial con revisión manual."
author: "ConsorcIA Team"
date: 2026-08-04
status: "validado parcialmente"
priority: "P1"
tags: [pdf, parsing, ingesta, pdf-inspector, anydoc, firecrawl, rust, ocr, ruteo, costos, xlsx, docx, consorcIA]
outcomes:
  - "Documentar qué es pdf-inspector y qué NO es (no hace OCR)"
  - "Fijar la arquitectura de capas con ruteo por página y por formato"
  - "Cuantificar el impacto en costo de GPU y en los unit economics"
  - "Registrar el argumento de determinismo frente al VLM"
  - "Registrar la validación medida sobre documentos argentinos reales (§6)"
  - "Fijar la política de extracción parcial con confianza declarada y revisión manual (§8)"
---

# PRD-05-08: Ingesta documental determinística (pdf-inspector + anydoc, capa 1)

> **Ninguno de los dos es un OCR.** `pdf-inspector` es un clasificador y extractor determinístico de PDFs de texto nativo, más un router hacia el OCR. `anydoc` es un normalizador de formatos office a Markdown. Los dos forman la **capa 1** de la ingesta documental, delante de [[PRD-05-05 OCR Service]], que queda como **capa 2** para lo escaneado y las imágenes.

| Paquete | Rol | Versión relevada | Runtime |
|---|---|---|---|
| `@firecrawl/pdf-inspector` | Capa 1a — PDFs: clasificación, extracción, ruteo, coordenadas | **1.12.0** (2026-08-04) | Rust + napi, CPU |
| `@firecrawl/anydoc` | Capa 1b — formatos office: Word, Excel, PowerPoint, ODF, RTF, EPUB, CSV | **0.1.2** (2026-08-04) | Rust + napi, CPU |

- **Repositorios:** `https://github.com/firecrawl/pdf-inspector` (MIT, ~10.000 stars) y `https://github.com/firecrawl/anydoc` (MIT, creado 2026-08-03).
- **Requieren GPU:** no. **Requieren LLM:** no. Pattern matching y heurísticas.
- **Estado de la decisión:** **adoptado como formato de ingesta del producto.** §6.1, §6.2 y §6.5 validados y medidos; §6.3 bloqueado por la capa 2 (§6.6); §6.4 pendiente.

> ⚠️ **Corrección de versión.** La revisión inicial de este documento (2026-08-03) citaba pdf-inspector **0.2.6**. La versión real en npm es **1.12.0**. El benchmark de §1.3 corresponde a 0.2.6 y quedó obsoleto; toda la validación de §6 corrió sobre 1.12.0.

---

## 1. Qué hace y qué no

### 1.1 pdf-inspector — hace

| Capacidad | Detalle | Medido (§6) |
|---|---|---|
| **Clasificación** | `TextBased` / `Scanned` / `ImageBased` / `Mixed` con score de confianza 0.0-1.0. Lee operadores `Tj`/`TJ` (texto) vs `Do` (imagen) en los content streams, sin cargar los objetos completos. | **0.3–4.7ms** sobre 20 PDFs reales (el PRD estimaba 10-50ms) |
| **Extracción a Markdown** | Títulos H1-H4 por tamaño de fuente, listas, negrita/itálica, tablas, links, saltos de página, rejuntado de palabras cortadas, filtrado de números de página, colapso de dot leaders. | **1.4–25.2ms** |
| **Extracción con coordenadas** | `extractTextWithPositions()`: texto con X/Y, ancho/alto, fuente, tamaño, página, flags de estilo. | **11ms / 403 ítems** en una liquidación de 3 páginas |
| **Extracción de texto plano** | `extractText()`: texto sin estructura. Sobrevive a PDFs que rompen el camino de Markdown. | Ver §6.5 |
| **Ruteo por página** | Devuelve `pagesNeedingOcr`: las páginas específicas sin texto. Habilita ruteo **por página**, no todo-o-nada. | `[]` en 20/20 del corpus |
| **Detección de formato por magic bytes** | Rechaza no-PDFs con error tipeado y accionable. | `Not a PDF: file appears to be a JPEG image` |
| **Estrategias de escaneo** | `EarlyExit` (default), `Full`, `Sample(n)`, `Pages(vec)`. | No ejercitado |

### 1.2 pdf-inspector — no hace

- **No hace OCR.** Detecta lo escaneado y lo flaggea; no lo procesa.
- **No lee imágenes** (JPG/PNG): solo PDF. Las fotos van directo a capa 2.
- **No interpreta semánticamente.** Devuelve estructura, no campos de dominio. Ver §4.2.
- **No expone detección de tablas en una sola llamada.** Ver la corrección de §6.2.

### 1.3 Benchmark publicado (pdf-inspector 0.2.6 — obsoleto)

Corpus `opendataloader-bench` (200 PDFs, tercero), OCR deshabilitado, Apple M4 Pro, 2026-07-31:

| Engine | Overall | Reading Order | Tablas (TEDS) | Títulos | Velocidad (200 docs) |
|---|---|---|---|---|---|
| **pdf-inspector 0.2.6** | **0.875** | **0.915** | **0.814** | 0.788 | **0.470s** |
| liteparse 2.10.1 | 0.873 | 0.913 | 0.693 | **0.811** | 0.750s |
| opendataloader 2.2.1 | 0.831 | 0.902 | 0.489 | 0.739 | 2.569s |
| pymupdf4llm 0.2.0 | 0.735 | 0.886 | 0.401 | 0.424 | 17.117s |
| markitdown 0.1.5 | 0.589 | 0.844 | 0.273 | 0.000 | 16.165s |

**Lectura honesta:** el overall es empate técnico con liteparse (0.875 vs 0.873). La ventaja real está en **tablas** (+17%) y **velocidad** (1.6x sobre el segundo). No se adoptó por el "overall" ni por este benchmark: se adoptó por §6.

### 1.4 anydoc — el normalizador de formatos office

Convierte 14 formatos a Markdown GFH con un único serializador, en Rust puro, sin modelos ni servicios externos. Mediana publicada: 4.7ms.

| Familia | Extensiones |
|---|---|
| Word | `.doc`, `.docx`, `.docm` |
| Excel | `.xls`, `.xlsx`, `.xlsm`, `.xlsb` |
| PowerPoint | `.ppt`, `.pps`, `.pot`, `.pptx`, `.pptm`, `.ppsx`, `.ppsm` |
| OpenDocument | `.odt`, `.ods`, `.odp` |
| Otros | `.rtf`, `.epub`, `.csv`, `.pdf` |

**Lo decisivo, y lo que el nombre esconde: para PDFs, anydoc *es* pdf-inspector.** Lo empaqueta y delega. Verificado byte a byte en §6.7: 15/15 documentos producen Markdown idéntico, falla en el mismo archivo con el mismo mensaje y rechaza los mismos JPEG.

**Y para PDFs anydoc pierde capacidades.** Su API completa es `toDocument`, `toMarkdown`, `toMarkdownBytes`, `formatFromBytes/Path/Extension`. No hay `classifyPdf` — **no hay `pagesNeedingOcr`**, o sea que se pierde el ruteo por página, que es la palanca de costo de toda la arquitectura. No hay `extractTextWithPositions` — se pierde la salida por coordenadas, que es lo único que salva el caso de §6.2.

> **Consecuencia de diseño: anydoc NO reemplaza a pdf-inspector. La ruta PDF va directo a pdf-inspector; anydoc atiende únicamente los formatos que pdf-inspector no lee.**

**El modelo de documento de anydoc sí es una ganancia real para planillas.** `toDocument()` sobre un `.xlsx` devuelve una **grilla de celdas con `colSpan`/`rowSpan`** en 0.3ms: la asociación fila↔columna↔importe está preservada por construcción — exactamente lo que el PDF de §6.2 destruye. Ver la palanca de producto en §8.4.

---

## 2. Por qué encaja con nuestro mix documental

Los flujos de **alto volumen y recurrentes** de ConsorcIA son PDF nativo digital y planilla, no papel escaneado:

| Documento | Origen | Tipo | Capa | Validado |
|---|---|---|---|---|
| Facturas de servicios (EPE, Aguas Santafesinas, Litoral Gas) | Portal / email del prestador | Texto | 1a | ✅ 9 docs |
| Telefonía (Claro, Personal) | Portal | Texto | 1a | ✅ 3 docs |
| Facturas electrónicas AFIP de proveedores | Obligatorio por ley | Texto | 1a | ✅ 4 docs |
| Liquidaciones de terceros (migración de cartera) | Software de otro administrador | Texto | 1a | ✅ 4 docs |
| Boletas de impuestos (API, DReI, Rentas) | Descarga del portal | Texto | 1a | ⬜ sin corpus |
| Recibos de sueldo del encargado | Generados | Texto | 1a | ⬜ sin corpus |
| Liquidaciones y planillas en Excel | Administrador | Planilla | 1b | ⬜ solo sintético |
| Actas de asamblea y reglamentos en Word | Administrador | Documento | 1b | ⬜ sin corpus |
| Extractos bancarios en CSV | Banco | Planilla | 1b | ⬜ sin corpus |
| Comprobantes de transferencia | Screenshot / foto | Imagen | 2 | ⬜ bloqueado (§6.6) |
| Actas y reglamentos viejos | Papel escaneado | Escaneado | 2 | ⬜ bloqueado (§6.6) |
| Fotos que sube un habitante | Cámara | Imagen | 2 | ⬜ bloqueado (§6.6) |

Firecrawl estima que el ~54% de los PDFs en general no necesitan OCR. La estimación de este PRD para nuestro mix era 70-85%. **La medición dio 100% sobre 20 PDFs** — con el sesgo declarado en §6.1.

---

## 3. Argumentos a favor

### 3.1 Determinismo — el argumento principal

Unlimited-OCR es un **VLM**: lee píxeles y puede alucinar un dígito. pdf-inspector **no infiere texto: lee los objetos de texto que ya están en el PDF**.

Para montos que alimentan un motor contable determinístico, extraer los bytes literales es categóricamente más seguro que hacer que un modelo mire una imagen.

Esto es **coherencia con el Principio Rector** (`PRD-01-01 §5`): los LLM no calculan. Un VLM que lee `$245.678,90` como `$245.678,00` es exactamente ese fallo entrando por la puerta de atrás — el número nunca fue "calculado" por el modelo, pero fue *percibido* por él, y el motor determinístico lo consume como verdad.

> **La capa 1 cumple mejor nuestro propio principio rector que el OCR que teníamos planificado.**

La validación de §6.2 lo demuestra con números: la tabla de prorrateo de Córdoba se extrajo y **cerró contra el total impreso del propio documento con $2 de diferencia sobre $17,6 millones**. Eso no es una métrica de calidad estimada por un juez: es una verificación aritmética contra la fuente.

Consecuencia sobre `PRD-05-05 §5.2`: el umbral de "confianza <70% → revisión humana" aplica a la capa 2. En capa 1 no existe un problema de *confianza de lectura*; existe un problema de *mapeo de estructura a dominio*, que es distinto y más tratable. La política que lo gobierna está en §8.

### 3.2 Costo — el número que decide

`PRD-05-05 §4.2` planifica GPU cloud a **USD 200-400/mes** en producción inicial y **USD 500-1.000/mes** a escala. Contra eso:

- `PRD-01-03 §2.1` fija el costo de infra en **ARS 3.500 (~USD 3,50) por edificio/mes**.
- **A 100 edificios el presupuesto total de infra es USD 350 — una sola GPU de USD 400 se lo come entero.**
- `PRD-01-03 §6.2` da USD 1.000 de infra+tokens para toda la Fase 2: la GPU sería el **20-40%** del total. Es el ítem individual más caro de la infraestructura.

La capa 1 corre en **CPU, in-process en el backend Node** (bindings napi, sin microservicio nuevo), a costo marginal $0. La medición de §6.1 dice que **el 100% del corpus PDF se resuelve sin tocar GPU**.

No es una optimización: es lo que hace que los unit economics cierren hasta que el volumen justifique la GPU. Y refuerza el moat declarado de costos operativos 70-85% menores (`PRD-01-04 §4.1`).

### 3.3 Latencia y menos infraestructura

Medido: **0.3–25.2ms** contra 2-10s del VLM — dos órdenes de magnitud, mejor de lo que este PRD estimaba (~150ms). `PRD-05-05 §5.3` diseña cola Redis + worker + notificación al admin para evitar timeouts. **Para todo lo que resuelve la capa 1 esa cola no hace falta**: el flujo es sincrónico y el admin ve el resultado al subir el archivo. La cola queda solo para capa 2.

---

## 4. Contras y costos reales

### 4.1 No reemplaza al OCR Service

Escaneados, fotos e imágenes siguen necesitando el VLM. El alcance de `PRD-05-05` **no se reduce**: recibe menos tráfico, no menos funcionalidad. Hay que construir las dos capas — y hoy la capa 2 no está construida (§6.6).

### 4.2 Devuelve estructura, no semántica — el costo honesto

Unlimited-OCR con el prompt de `PRD-05-05 §3.2` hace extracción **e interpretación** en un solo tiro: devuelve `conceptos`, `montos`, `totales`, `período`. La capa 1 devuelve Markdown o coordenadas, y **el mapeo a concepto / monto / categoría queda por hacer**.

Mueve trabajo, no lo elimina. Hace falta una **capa de mapeo semántico** (reglas + LLM de texto). Mitigación: pasarle Markdown limpio a **Nemotron** —ya en el stack (`PRD-01-01 §6`)— es dramáticamente más barato que un VLM en GPU. Pero son **más piezas de las que tiene el diseño actual**, y §6.2 agrega una: para los documentos alineados por espacios el input del LLM no es Markdown, son **filas reconstruidas por coordenadas**.

### 4.3 Las tablas: el riesgo se confirmó, y depende del emisor

Este PRD anticipaba que las tablas de distribución por UF con coeficientes eran el caso que podía romper. **Se confirmó, y la partición no es por tipo de documento sino por quién lo emite** (§6.2): las tablas dibujadas con rectángulos se extraen perfectas, las alineadas con espacios se destruyen. Dos administradores, dos resultados opuestos, mismo tipo de documento.

### 4.4 Otros

| Contra | Detalle | Mitigación |
|---|---|---|
| anydoc es v0.1.2 con un día de vida | Repo creado 2026-08-03. Los 541 stars en 24h son hype de lanzamiento, no rodaje | Pinear versión exacta. La ruta crítica (PDF) no depende de él |
| Doble copia del parser PDF | anydoc empaqueta pdf-inspector: instalar los dos mete dos copias del mismo parser nativo, que pueden divergir de versión | Fijar pdf-inspector como la dependencia que manda; auditar la versión anidada de anydoc en cada bump |
| Módulo nativo | Build multi-arch en Docker (glibc/musl, arm64/amd64) | §6.4, pendiente |
| Benchmarks de vendor | El de anydoc usa como ground truth el render de **LibreOffice**, que es uno de los siete competidores medidos y al que le saca 40 puntos. Juez LLM, corpus no redistribuible, no reproducible | No se adoptó por ninguno de los dos benchmarks: se adoptó por §6 |
| Deriva de versión del PRD | El documento citaba 0.2.6 cuando la versión real era 1.12.0, un día después | Registrar versión medida, no versión leída |

---

## 5. Arquitectura de capas

```
Documento entra
  │
  ├─ sniffing de formato por magic bytes (no por extensión ni MIME del cliente)
  │
  ├─ ¿imagen (jpg/png/heic)? ─────────────────────► CAPA 2 (OCR Service, VLM/GPU)
  │
  ├─ ¿formato office (docx/xlsx/pptx/odf/rtf/epub/csv)?
  │     └─► CAPA 1b · anydoc (CPU, ~1-5ms)
  │           ├─ planillas y tablas ─► toDocument() → grilla de celdas
  │           └─ prosa ─────────────► toMarkdown()
  │
  └─ ¿PDF? ─► CAPA 1a · pdf-inspector.classifyPdf() (CPU, in-process, <5ms)
       │
       ├─ TextBased ─► processPdf() → Markdown
       │    ├─ ok ────────────────► mapeo semántico (reglas + Nemotron)
       │    └─ throw ────────────► extractText() → texto plano → mapeo semántico
       │                            └─ throw ──► CAPA 2
       │
       ├─ tabla crítica alineada por espacios (§6.2)
       │    └─► extractTextWithPositions() → reconstrucción por bandas X/Y
       │
       ├─ Mixed ──────────────────► capa 1 las páginas de texto
       │                            + SOLO `pagesNeedingOcr` a CAPA 2
       │
       ├─ Scanned / ImageBased ───► CAPA 2 completo
       │
       └─ encoding roto ──────────► CAPA 2 (fallback)

  Todo camino termina en el sobre de resultado de §8: nunca en una excepción cruda.
```

### 5.1 Tres propiedades que no son obvias

- **Ruteo por página.** Un PDF `Mixed` —texto con un anexo escaneado— manda solo las páginas escaneadas a la GPU. En documentos largos es una palanca de costo real, no marginal.
- **El sniffing va primero, y por bytes.** Los dos paquetes detectan formato por contenido, no por extensión, y devuelven errores tipeados. El router debe despachar con eso — un `.pdf` que en realidad es un JPEG, o un `.Pdf` con mayúscula (hay uno en el corpus), no deben llegar al motor equivocado.
- **Build WASM.** pdf-inspector puede clasificar y extraer **en el browser**, antes de subir: preview instantáneo, cero round-trip y cero cómputo servidor para los PDFs de texto, y el documento no sale del dispositivo para clasificarse (beneficio también de privacidad, Ley 25.326). **No para la v1**, pero vale explorarlo.

### 5.2 Impacto sobre PRD-05-05

`PRD-05-05` sigue vigente como especificación de la capa 2, con cuatro ajustes a integrar:

1. El OCR Service deja de ser la puerta de entrada: recibe tráfico ya filtrado por capa 1.
2. La cola async (`§5.3`) aplica solo a capa 2.
3. El dimensionamiento de GPU (`§4.2`/`§4.3`) se recalcula sobre el tráfico residual, no sobre el total.
4. **El healthcheck actual miente** y hay que arreglarlo (§6.6).

---

## 6. Validación sobre corpus argentino real

**Corpus:** 20 PDFs + 3 JPEG en `app/tmp`, sin duplicados (verificado por MD5). Tres prestadoras de servicios (Aguas Santafesinas ×4, EPE Santa Fe ×3, Litoral Gas ×2), telefonía (Claro ×2, Personal ×1), facturas electrónicas AFIP ×4, liquidaciones de expensas de **dos administradores distintos** (Estudio Priotti: ordinarias + extraordinarias; administración de Córdoba: mayo + junio 2026), y 3 fotos de expensas en JPEG 1600×900.

**Entorno:** `@firecrawl/pdf-inspector` 1.12.0 y `@firecrawl/anydoc` 0.1.2 sobre Node 22.16.0, macOS arm64, CPU.

### 6.1 Mix real — ✅ validado, con sesgo declarado

**20/20 PDFs `TextBased`, `pagesNeedingOcr: []` en todos.** Confianza 1.0 en 19; 0.75 en el resumen de Personal (4 páginas). Clasificación en **0.3–4.7ms**, Markdown completo en **1.4–25.2ms** (los dos de Litoral Gas son los más lentos, ~11.1K caracteres cada uno).

> **El sesgo, explícito:** todos los PDFs del corpus son descargas de portal o adjuntos de email. La cola escaneada no vive ahí — vive en lo que el administrador fotografía o pasa por scanner, y de eso el corpus tiene 3 JPEG que la capa 1 no toca por diseño. **La estimación de 70-85% de §2 no se refuta ni se confirma; lo que se confirma es que el canal digital es 100% capa 1.**

### 6.2 Tablas del dominio — ✅ validado, con veredicto partido

**El resultado depende del administrador que emite, no del tipo de documento.**

**Administración de Córdoba — extracción perfecta y verificada aritméticamente.** La tabla de prorrateo sale limpia: 23 unidades con ID, coeficiente % y tres columnas de rubro. Verificación contra el propio documento:

| Control | Valor |
|---|---|
| Suma de las tres columnas extraídas | $17.662.343 |
| TOTAL impreso en el documento | $17.662.345 |
| TOTAL GASTOS DEL MES impreso | $17.662.350,13 |
| Diferencia | **$2 y $7,13** — redondeo de los enteros por unidad |

No se perdió ninguna fila. La columna de coeficientes es internamente consistente: RUBRO 1 = 63.533 × %, verificado en tres filas independientes.

**Estudio Priotti — colapso total del Markdown.** Los 18 ítems de gasto (fecha, proveedor, CUIT, número de factura, concepto) caen en **una sola celda**, y los importes en otra celda como secuencia separada por espacios: `Comunes 184456.33 264764.00 685556.87 -60000.00 ...`. La asociación gasto↔importe↔columna se destruye por completo. Hay además ruido de glifos superpuestos ("Electricista Alejandro Olguin-" repetido 13 veces: negrita falsa por sobreimpresión).

La diferencia técnica: Córdoba dibuja la tabla con rectángulos, Priotti la alinea con espacios. La detección por rectángulos funciona; la heurística por alineación no.

**Hay salida, en CPU y determinística.** `extractTextWithPositions()` devuelve 403 ítems con coordenadas en **11ms**, y la asociación se reconstruye:

- **Filas por banda Y:** y=668 → Banco Roela ↔ importe 184.456,33 (x=264); y=624 → Sancor ↔ 264.764,00.
- **Columnas por banda X — y esto *es* la distribución del prorrateo:** Comunes x≈264, Deptos x≈319, Deptos PA x≈374, Cocheras x≈483-487.
- **Regla no obvia:** el importe se ancla a la **última línea del bloque**, no a la línea de la fecha. Las dos filas de EPE ocupan y=581 y y=565, y su importe está en y=550. El agrupamiento tiene que ser por bloque (de línea-con-fecha a la siguiente), no por línea.

> **Corrección a §1.1 de la versión anterior:** el "doble modo de detección de tablas" no existe como llamada única. `extractTablesWithStructure`, `extractTablesWithStructureCells` y `extractTablesWithStructureAuto` **las tres fallan** con `Given napi value is not an array`: piden un array de regiones. No hay modo automático a pesar del nombre `Auto`. Lo que hay es Markdown (falla en tablas alineadas por espacios) o coordenadas crudas (funciona, pero el armado de filas es código nuestro).

**Un dato del dominio, no del extractor:** los coeficientes de Córdoba **suman 108,61%** entre las 23 unidades, y la unidad 00-01 (el local) tiene % pero no tiene RUBRO 1 ni 2. Son bases de prorrateo distintas por rubro. **Cualquier validación que asuma "los coeficientes suman 100" va a rechazar liquidaciones válidas.** A confirmar con administradores antes de modelarlo.

### 6.3 Comparación contra capa 2 — ⛔ bloqueado

No por falta de GPU: **porque la capa 2 no existe todavía**. Ver §6.6.

### 6.4 Build multi-arch en Docker — ✅ validado (2026-08-11)

La imagen de **producción** del backend (`backend/Dockerfile`, node:20-alpine, `npm ci` con prune de devDeps) construye y los módulos nativos cargan en las dos arquitecturas objetivo, con smoke de runtime (`import` + símbolo exportado):

| Plataforma | libc | Resultado |
|---|---|---|
| `linux/arm64` (host dev, Apple Silicon) | musl (alpine) | ✅ `pdf-inspector` + `anydoc` + `@prisma/client` |
| `linux/amd64` (buildx emulado, Rosetta) | musl (alpine) | ✅ idem |
| `linux/amd64` CI (ubuntu) | glibc | ✅ la suite corre los módulos en cada push |

Los prebuilds napi de los dos paquetes cubren musl y glibc sin toolchain de compilación en la imagen (no hace falta `apk add python3 make g++`).

**Hallazgo al validar (bug preexistente, corregido):** la imagen de producción no booteaba — `@prisma/client` estaba en devDependencies y el Dockerfile nunca corría `prisma generate`. Fix: `@prisma/client` a dependencies, schema copiado antes del install y `npx prisma generate && npm prune --omit=dev` en el builder.

### 6.5 Encodings argentinos — ✅ validado, con una falla real distinta a la esperada

**1 de 20 documentos (5%) rompe el camino de Markdown:** `telefonia-claroComprobante_2401737.pdf` tira `PDF parsing error: couldn't parse input: invalid content stream` en `processPdf()`. Pero `extractText()` sobre el mismo archivo devuelve **5.910 caracteres sin problema**.

> **Consecuencia de diseño: la capa 1 necesita tres escalones, no dos.** `processPdf()` → `extractText()` → capa 2. Si solo se captura la excepción y se cae a GPU, se quema OCR en documentos que tienen todo el texto nativo disponible.

El flag de encoding roto que este PRD esperaba no fue el mecanismo que disparó: fue una excepción de parseo del content stream. El fallback hay que construirlo sobre la excepción, no sobre el flag.

**Los 4 comprobantes AFIP pasan enteros.** Todos los campos presentes como texto: CUIT emisor y receptor, tipo, punto de venta, número de comprobante, fecha de emisión, vencimiento de pago, período facturado, neto gravado, IVA discriminado por alícuota, importe total, CAE y su vencimiento. Mismo patrón de colapso de tabla que el resto, pero mapeable por LLM sin dificultad.

**Los JPEG se rechazan bien:** `Not a PDF: file appears to be a JPEG image`, por magic bytes, con error tipeado y usable por el router.

### 6.6 Hallazgo no planificado: la capa 2 es un scaffold, no un OCR

Relevado sobre el stack corriendo (2026-08-04):

- `docker ps` muestra 11 contenedores de ConsorcIA arriba. **`consorcIA-ocr` no está entre ellos.**
- `docker-compose.yml:95` lo declara detrás de `profiles: ["gpu"]`, así que un `up -d` normal no lo levanta nunca.
- El host es **arm64**; el servicio pide `CUDA_VISIBLE_DEVICES` y el bloque `deploy.resources.reservations.devices` está comentado con la nota *"Requiere GPU NVIDIA (no disponible en macOS)"*. En esta máquina no puede correr.
- **`services/ocr/main.py` son 46 líneas.** `POST /parse` tiene dos `raise HTTPException(501)` y **ningún código de inferencia**. `_model` se inicializa en `None` y nunca se asigna: la carga lazy está comentada como intención, no implementada. Hay un `TODO(PRD-04-07)` marcando el parseo real como pendiente.
- ~~**El healthcheck miente.**~~ **Corregido (2026-08-11):** `/health` devuelve **503 `degraded`** mientras `model_loaded` sea `false` — verde significa "el modelo está cargado", no "FastAPI arrancó". Verificado con el contenedor real: el healthcheck de compose queda `unhealthy` (curl -f sobre el 503).

**Consecuencia:** las 3 fotos de expensas del corpus **no tienen hoy ningún camino de procesamiento en el stack** — pdf-inspector las rechaza por magic bytes y `/parse` devuelve 501. Y §6.3 no se puede medir hasta implementar la capa 2.

### 6.7 anydoc sobre el mismo corpus — ✅ verificado

| Verificación | Resultado |
|---|---|
| Markdown idéntico a pdf-inspector | **15/15 byte a byte** (`cmp` exacto, 0 diferencias) |
| Falla en el mismo archivo | Sí — `malformed document: couldn't parse input: invalid content stream` |
| Rechaza los mismos JPEG | Sí — `unsupported input: unrecognized file content` |
| Aporta sobre PDFs | **Ninguno.** Delega en pdf-inspector |
| Pierde sobre PDFs | `classifyPdf` y `extractTextWithPositions` — ruteo por página y coordenadas |
| `.xlsx` → `toDocument()` | Grilla real con `colSpan`/`rowSpan` en **0.3ms** (probado sobre planilla sintética de prorrateo, 24 unidades) |
| `.xlsx` → `toMarkdown()` | **Emite la primera fila vacía y el header real cae en el cuerpo.** Para planillas usar `toDocument()`, no `toMarkdown()` |

> Advertencia de método: el `.xlsx` fue **sintético, generado para esta prueba**. Validar contra material sintético es exactamente el error que este §6 dice no cometer. **Falta un `.xlsx` y un `.docx` reales** — una liquidación en planilla y un acta de asamblea — antes de considerar la ruta 1b validada.

### 6.8 Prototipo de resaltado visual (EPIC-02 B2+B4) — ✅ validado, con una limitación medida

Prototipo del visor con capa de resaltado (2026-08-05) sobre la factura EPE del corpus, con pdf.js 4.10.38 en el frontend. Verificación visual con capturas a 75/150/200% de zoom y bidireccional campo↔región funcionando. Código en `frontend/src/pages/PrototipoIngestaPage.jsx` (ruta `/prototipo/ingesta`).

**Convención de coordenadas, verificada empíricamente.** `extractTextWithPositions()` devuelve **espacio PDF nativo (user space)**: origen abajo-izquierda, Y hacia arriba, unidades de 1/72", `page` 0-indexed, `y` = borde inferior del bounding box y `height` ≈ em-box de la fuente. Ojo: los typings documentan "top-left origin" pero eso aplica solo a las coordenadas de *entrada* de las APIs de regiones (`extractTextInRegions`), no a esta salida. El mapeo exacto al render es una sola llamada de pdf.js: `viewport.convertToViewportRectangle([x, y, x+w, y+h])`, que resuelve origen, **rotación de página** y scale. No escribir fórmulas manuales.

**Recomendación de implementación para B2:** divs overlay (no SVG ni canvas overlay), un rect por ítem, canvas con cancelación de `renderTask` al re-renderizar por zoom.

**Limitación medida: `width=0` dependiente del PDF.** En la factura EPE los 219 ítems llegan con `width=0`; `032.pdf` da 0/61 y un AFIP da 1/70, pero `gas-santafe-*.pdf` da 892/895 correctos. Depende del PDF (probablemente del path de fuentes), no del llamador. Workaround del prototipo: ancho estimado con `canvas.measureText` al `fontSize` del ítem — suficiente para hover visual, no para pixel-perfect. Opciones antes de S5-B: (a) reportar a Firecrawl con estos PDFs; (b) medir client-side con la fuente real embebida vía FontFace; (c) cruzar con `page.getTextContent()` de pdf.js por texto+posición.

**Segunda limitación medida (2026-08-05, prototipo multi-documento): coordenadas degradadas por ítem.** En `gas-santafe-F8160338919.pdf`, **334 de 495 ítems de la página 1 caen fuera de los límites de la página** (x hasta ~12.400 sobre una página de 595pt; y hasta 881 sobre 841pt). El resto de los ítems coincide exacto con pdf.js (`getTextContent`). No es un scale global: es por ítem, probablemente text matrices escaladas que pdf-inspector no aplica. **La extracción de texto y valores no se afecta** — el vencimiento y el monto de gas salen correctos — lo que se degrada es la provenance visual. Regla de detección: >20% de ítems fuera de página → el documento entra en "resaltado degradado": se muestran los valores, se dice en castellano que la verificación visual es manual, y el fix real es la opción (c) de arriba (cruzar con pdf.js), que pasa de recomendación a necesidad demostrada.

> **Resuelto con la opción (c) (2026-08-11):** `services/docproc/reparar.js` cruza los ítems degradados con `getTextContent()` de pdf.js en el backend (match exacto por texto normalizado + fallback por substring, ganando el candidato de longitud más cercana, con sanity de página). Medido sobre gas: 51% de ítems fuera de página en la página 1 → **86% reparado, 14% residual — bajo el umbral del 20%**, la degradación se levanta y el overlay vuelve para este emisor (495 rects verificados en el e2e multi-página). Efecto colateral: el reparo también resuelve el `width=0` (el ancho viene de pdf.js). El sobre declara `documento.reparacion` (motor, % antes/después, exacto/substring/sinMatch) y, si el residual supera el umbral, la degradación sigue declarada. Si el reparo mismo falla, se declara la degradación original.

---

## 7. Decisiones de diseño clave

| Decisión | Elección | Justificación |
|---|---|---|
| **Rol de pdf-inspector** | Capa 1a: clasificación + extracción + coordenadas + ruteo de PDFs | No hace OCR; complementa, no reemplaza (§1.2) |
| **Rol de anydoc** | Capa 1b: **solo** formatos office. La ruta PDF no pasa por él | Para PDFs es pdf-inspector con menos API (§1.4, §6.7) |
| **Rol de Unlimited-OCR** | Capa 2: escaneados, imágenes y fallback | Sigue siendo necesario y propio, no se terceriza (`PRD-05-07 §8`) |
| **Dónde corre la capa 1** | In-process en el backend Node (bindings napi) | Sin microservicio nuevo, CPU, costo marginal $0 (§3.2) |
| **Despacho de formato** | Sniffing por magic bytes, nunca por extensión ni MIME del cliente | Hay un `.Pdf` con mayúscula en el corpus; los errores tipeados son usables (§5.1) |
| **Fallback de PDF** | Tres escalones: `processPdf` → `extractText` → capa 2 | 5% del corpus pierde Markdown y conserva el texto (§6.5) |
| **Tablas alineadas por espacios** | `extractTextWithPositions` + reconstrucción por bandas X/Y | Es la única ruta determinística para el caso Priotti (§6.2) |
| **Planillas** | `toDocument()`, no `toMarkdown()` | El Markdown pierde el header; la grilla preserva fila↔columna (§6.7) |
| **Mapeo semántico** | Reglas + Nemotron sobre Markdown **o sobre filas reconstruidas** | Mucho más barato que VLM en GPU; asume más piezas (§4.2) |
| **Cola async** | Solo capa 2 | Capa 1 es sincrónica a <26ms (§3.3) |
| **Fallo de parseo** | Extracción parcial con confianza declarada + aviso de revisión manual. **Nunca excepción cruda al usuario** | §8 |
| **Coeficientes de prorrateo** | No validar contra "suma = 100%" | Bases distintas por rubro; Córdoba suma 108,61% y es válido (§6.2) |
| **WASM en browser** | Fuera de la v1, a explorar | Preview instantáneo y beneficio de privacidad (§5.1) |
| **Versionado** | Pinear versión exacta de los dos. pdf-inspector es la que manda | anydoc empaqueta una copia anidada que puede divergir (§4.4) |
| **Adopción** | **Adoptado como formato de ingesta del producto** (2026-08-04) | §6.1, §6.2 y §6.5 medidos sobre corpus real; §6.3 y §6.4 abiertos |

---

## 8. Política de extracción parcial y revisión manual

**Regla rectora: ningún documento se rechaza en silencio y ningún dato dudoso entra al motor contable sin que un humano lo confirme.** Si un formato o un documento no se puede parsear con confianza, se devuelve **lo que sí se pudo extraer con confianza** y se avisa explícitamente que requiere revisión manual.

Esto no es tolerancia al error: es la contracara del Principio Rector (`PRD-01-01 §5`). Un motor determinístico no puede consumir un campo que la capa de ingesta no puede garantizar. La alternativa —adivinar para no mostrar un error— es precisamente el fallo que el principio prohíbe.

### 8.1 Estados del resultado

| Estado | Significado | Qué ve el administrador |
|---|---|---|
| `complete` | Todos los campos requeridos extraídos con confianza alta | Resultado listo para confirmar |
| `partial` | Algunos campos con confianza suficiente, otros faltantes o dudosos | Formulario precargado con lo confiable; los huecos marcados y editables |
| `manual_review_required` | Nada extraíble con confianza, o un campo crítico dudoso | Aviso claro + el documento a la vista + carga manual asistida |
| `unsupported_format` | Formato que no sabemos leer | Aviso con el formato detectado y qué formatos sí aceptamos |

### 8.2 Sobre de resultado

Todo camino de la capa 1 y la capa 2 devuelve la misma forma. Nunca una excepción cruda al usuario.

```ts
{
  source: {
    detectedFormat: 'pdf' | 'xlsx' | 'docx' | 'jpeg' | ... | null,  // por magic bytes
    engine: 'pdf-inspector' | 'anydoc' | 'ocr-service',
    layer: '1a' | '1b' | '2',
    path: 'markdown' | 'plain-text' | 'positions' | 'grid' | 'vlm',  // qué escalón resolvió
  },
  status: 'complete' | 'partial' | 'manual_review_required' | 'unsupported_format',
  fields: [{
    name: 'importeTotal',
    value: '10826.48',
    confidence: 'high' | 'medium' | 'low',
    provenance: { page: 1, y: 550, x: 487 } | { cell: 'C24' } | { line: 47 },
  }],
  unextracted: [{ field: 'fechaVencimiento', reason: 'múltiples candidatos en el documento' }],
  requiresManualReview: boolean,
  reviewReason: string | null,     // en castellano, mostrable al usuario
  raw: { markdown?, text?, positions? },  // siempre, para auditoría y reproceso
}
```

### 8.3 Reglas duras

1. **Preferir la omisión a la invención.** Un campo que no se puede leer con confianza va a `unextracted` con motivo. Nunca un valor plausible sin respaldo.
2. **Provenance obligatorio.** Todo campo extraído dice de dónde salió (página + coordenada, celda, o línea). Sin provenance no hay auditoría ni reproceso, y la validación de §6.2 no habría sido posible.
3. **Un campo crítico dudoso degrada todo el documento** a `manual_review_required`. Los críticos: `importeTotal`, `fechaVencimiento`, `período`, `CUIT`, y en liquidaciones los coeficientes de prorrateo. Un importe mal leído se propaga a las expensas de todos los propietarios.
4. **Ambigüedad es baja confianza, no elección.** Los documentos del corpus lo exigen: EPE emite **múltiples vencimientos con recargo** (15/10 $65.153,10 / 25/09 $65.744,38 / 27/10 $65.744,37 más una leyenda de deuda impaga) y Personal muestra el total **enmascarado** (`$ **********`) en el cupón y correcto ($252.920,22) en el detalle. Agarrar el primer match de "TOTAL A PAGAR" o "Vencimiento" carga el número equivocado. **Varios candidatos → `low` + los candidatos a la vista para que el humano elija.** Sumado al corpus (2026-08-05): **EPE enmascara dígitos en el detalle** (`$****4.085,84`) pero emite los totales de cuota completos — la regla general es que el campo crítico se toma de donde viene completo, no de donde aparece primero, y la máscara con asteriscos es detectable por patrón (`$` seguido de `*`).
5. **Guardar siempre el crudo.** Markdown, texto o posiciones se persisten. Cuando mejore el mapeo, se reprocesa sin volver a pedir el archivo.
6. **El aviso de revisión se escribe para el administrador, no para el log.** "No pudimos leer la fecha de vencimiento de este documento: encontramos tres fechas posibles" y no `parse_error: ambiguous_date_candidates`.
7. **Formato desconocido no es un error del usuario.** Se nombra el formato detectado, se dice qué aceptamos, y se ofrece la carga manual. Nunca "archivo inválido".

### 8.4 La palanca de producto: pedir la planilla

`toDocument()` sobre `.xlsx` preserva fila↔columna↔importe por construcción (§6.7), justo lo que el PDF de Priotti destruye. **Cuando el administrador tenga las dos cosas, el flujo de importación debe pedir el Excel y ofrecer el PDF como segunda opción.** Convierte una extracción heurística y frágil en una determinística, y es una decisión de UX, no de ingeniería.

---

## 9. Qué falta para cerrar

| Punto | Estado | Qué necesita |
|---|---|---|
| §6.1 Mix real | ✅ medido | — |
| §6.2 Tablas del dominio | ✅ medido | Confirmar con administradores las bases de prorrateo por rubro |
| §6.5 Encodings | ✅ medido | — |
| §6.7 anydoc sobre PDFs | ✅ verificado | — |
| §6.8 Resaltado visual (EPIC-02 B2+B4) | ✅ prototipado | — |
| `width=0` en `extractTextWithPositions` | ⚠️ medido (§6.8) | Fix de pdf-inspector o workaround antes de S5-B |
| Coordenadas degradadas por ítem (gas) | ✅ resuelto (2026-08-11): reparo cruzando con pdf.js en el backend (§6.8) | — |
| Ruta 1b (office) | ⚠️ solo sintético | **Un `.xlsx` y un `.docx` reales** |
| §6.3 Comparación vs capa 2 | ⛔ bloqueado | **Implementar la capa 2** (§6.6), no conseguir GPU |
| §6.4 Build multi-arch | ✅ validado (2026-08-11) | — |
| Healthcheck del OCR Service | ✅ corregido (2026-08-11): 503 si `model_loaded: false` | — |
| Boletas de impuestos, recibos de sueldo, extractos bancarios, liquidación de CONSO | ⬜ sin corpus | Material real |

---

*Documento relacionado:* [[PRD-05-05 OCR Service]]
*Documento relacionado:* [[PRD-04-07 Importación Inteligente]]
*Documento relacionado:* [[PRD-03-04 Agente Documental]]
*Documento relacionado:* [[PRD-01-03 Modelo de Negocio]]
*Documento relacionado:* [[PRD-01-01 Visión del Producto]]
