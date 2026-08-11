# EPIC-01: Landing pública y captura de leads

- **Estado:** `standby` — discovery cerrado, no activada. No genera issues hasta aprobación humana.
- **Fuente:** [[PRD-01-01 Visión del Producto]], [[PRD-01-03 Modelo de Negocio]], [[PRD-01-04 Análisis Competitivo]]
- **PRD propio:** no existe. Si esta EPIC se activa, conviene crear `PRD-01-05 Adquisición y Landing`.
- **⚠️ Conflicto con el vault:** el pricing de esta EPIC (§7) **contradice** `PRD-01-03 §5.1` principios 1 y 2, `PRD-01-03 §1.1`, `PRD-01-01 §2.3` y la línea de posicionamiento de `PRD-01-03 §5.2`. Además elimina el plan Starter gratis (§7.3). Los PRDs deben actualizarse antes de activar.
- **Sprint sugerido:** paralelo a S5-S7 (no compite por el motor contable).
- **Discovery:** 2026-08-01 (rev. 2)

---

## 1. Objetivo

Landing pública que capture leads calificados para la beta, con la administradora
como único público que paga y dos públicos secundarios (consorcio, propietario)
como canal viral B2B2C.

**Métrica de éxito:** N leads de organizaciones con ≥5 edificios inscriptas a la
beta (objetivo del vault: 5 organizaciones / 10 edificios al Mes 4).

---

## 2. Decisiones tomadas en discovery

| # | Decisión | Justificación |
|---|---|---|
| D1 | **Modo waitlist / early access**, no "producto disponible" | El producto está en S4 de 7. No hay OCR, cobranzas, kanban, módulo personal ni benchmarking. Prometerlos quema el canal de referidos. |
| D2 | **El inquilino no es actor independiente. No aparece en la landing.** | Sin modelo de datos que lo soporte (rompe el invariante `organizacion_id`) y sin producto detrás. Diferido a §8. |
| D3 | **El hero le habla solo a la administradora** | Es el único actor que paga. El multi-público se presenta como *beneficio para el que paga* ("dejás de recibir 240 WhatsApps"), no como ofertas paralelas. |
| D4 | **El benchmarking va como visión, no como feature** | Es F3, y nadie compra lo que no puede evaluar. |
| D5 | **La IA se vende con su límite explícito** | El Principio Rector (`PRD-01-01 §5`): el núcleo contable es determinístico. Diferencia de Adminia y CONSO, que venden "IA" sin acotarla. En un mercado donde un coeficiente mal calculado es un juicio, "la IA no toca los números" es argumento de venta. |
| D6 | **CONSO es el norte competitivo, no ConsorcioAbierto** | CONSO es la app robusta del mercado. Nos medimos contra ella. Ver §6. |
| D7 | **Pricing plano: ARS 2.500 por UF dada de alta. Un solo plan (Pro), sin mínimo, sin tramos, sin descuento por cartera** | Ver §7. Contradice el vault y lo reemplaza. |
| D8 | **El fondo de reserva con rendimiento entra al pitch, en la sección de visión** | Ningún competidor lo tiene y en un país con inflación es argumento de asamblea. Va en visión y no como feature porque depende de [[PRD-05-07 Cresium]] (fase posterior) y su **viabilidad legal está sin analizar**. Sin CTA, sin fecha, sin afirmaciones sobre rendimientos. |

---

## 3. No-goals (explícitos)

- No se venden features de F2/F3 en presente. Todo lo no construido va como roadmap sin fecha.
- **No se menciona al inquilino autosuficiente en ninguna página.** Ni card, ni waitlist, ni visión.
- No hay checkout ni pricing con botón de compra. La conversión termina en lead capturado.
- No hay blog ni content marketing en esta EPIC.
- No se prometen fechas de disponibilidad en ningún copy.

---

## 4. Arquitectura de mensaje — landing principal

Orden por poder de conversión sobre una administradora de 5-20 edificios:

| # | Sección | Contenido | Ancla |
|---|---|---|---|
| 1 | **Hero** | Dolor concreto: "8 edificios, 240 propietarios, un WhatsApp." Promesa: liquidás en horas y cumplís la Ley 941 sin pensarlo. | `PRD-01-01 §1.2` |
| 2 | **Migración invertida** | "Traé tu cartera como está." Importación inteligente de PDFs y Excel. | `PRD-01-04 §4.1` |
| 3 | **Workflow end-to-end** | Timeline única: gasto → liquidación → notificación → **cobro** → transparencia. El cobro es el diferenciador vs CONSO (§6). | `PRD-01-01 §2.1` |
| 4 | **Las 3 configuraciones** | Toda tu cartera / Tu edificio / Tu propiedad. Router hacia landings específicas. | D3 |
| 5 | **Transparencia como producto** | "Tus propietarios dejan de preguntar en qué se gasta la plata." Reduce el churn de consorcios *del admin*. | `PRD-01-01 §1.3.4` |
| 6 | **IA con límite** | La IA parsea, conversa y explica. El cálculo es determinístico. | `PRD-01-01 §5` |
| 7 | **Compliance** | Ley 941, Ley 5983 CABA, CCyC art. 2064/2050. | `PRD-01-01 §1.2` |
| 8 | **Precio** | ARS 2.500/UF, transparente, sin letra chica. | §7 |
| 9 | **Visión** | Benchmarking, gestión personal del hogar y **fondo de reserva con rendimiento**, como hacia dónde va. Sin CTA. | D4, D8 |
| 10 | **CTA final** | "Sumate a la beta con migración asistida gratuita." | D1 |

**Ranking de atractivos** (usar este orden en cualquier copy): tiempo ahorrado en
liquidación → liquidación + cobro en un solo flujo → migración sin dolor → menos
WhatsApp → compliance → transparencia hacia propietarios → precio → IA → benchmarking.

---

## 5. Landings específicas

| Página | Promesa central | CTA | Paga | Nota |
|---|---|---|---|---|
| `/administradoras` | Liquidá 8 edificios en el tiempo que hoy te lleva uno | Demo + migración de cartera | Sí | Única con CTA de venta |
| `/consorcios` | Control y trazabilidad sin depender del admin (art. 2064 CCyC) | "Pedile a tu administrador que lo use" | No | **No vende, presiona.** Puede quemar la relación con administradoras que se sientan pasadas por encima. Copy revisado por humano antes de publicar. |
| `/propietarios` | Entendé tu expensa y tu costo real de vivienda | Waitlist | No (Premium F3) | — |

---

## 6. CONSO como norte competitivo

CONSO es la referencia: liquidación end-to-end, copiloto IA, OCR, Ley 941
impecable. Buena parte de lo que tiene son *wishes* nuestros que viven en F2/F3.
**Al precio de CONSO no podemos diferenciarnos por precio.** Hay que elegir sobre
qué features nos paramos.

### 6.1 Dónde CONSO no está (gaps de `PRD-01-04 §2.4`)

| Gap de CONSO | Nuestro sprint | ¿Disponible en beta? |
|---|---|---|
| **Sin cobros online consolidados (MP, QR)** | S6 | **Sí** |
| **100% B2B — sin experiencia del habitante** | S5 (portal residente) | **Sí** |
| Sin app móvil | F2 | No |
| Sin gestión personal del hogar | F3 | No |
| Sin benchmarking | F3 | No |

### 6.2 Sobre qué features nos apoyamos

Solo dos de los cinco gaps son reales dentro del horizonte de la beta, y son
justamente los dos que cierran el ciclo de plata:

1. **Liquidación + cobranza en un solo flujo.** CONSO liquida pero no cobra: el
   admin liquida en CONSO y concilia a mano. Nosotros cerramos gasto → liquidación
   → cobro → conciliación sin salir del sistema. Ataca el dolor #3 del vault
   (cobranzas ineficientes, morosidad, conciliación manual).
2. **El habitante existe.** CONSO es 100% B2B; el propietario no tiene dónde
   mirar. Nuestro portal de residente (S5) le saca al admin las consultas de
   encima y es la puerta del canal B2B2C.

**Mensaje contra CONSO:** *"CONSO te liquida. Nosotros te liquidamos, te cobramos
y te sacamos a los propietarios de encima."*

Los otros tres gaps (app, gestión personal, benchmarking) son el **roadmap
diferencial** — se muestran en la sección de visión, sin CTA ni fecha.

### 6.3 Deuda competitiva a cerrar

Al precio de CONSO, estas ausencias pesan: **OCR de facturas** y **copiloto IA**.
Hoy CONSO los tiene y nosotros no. Es la razón por la que la beta va gratis
(`PRD-01-03 §6.1`): no podemos cobrar precio CONSO con menos producto que CONSO.

El **OCR es la prioridad de la fase inmediata siguiente** y es **propio, no
tercerizado** — la arquitectura y el servicio ya están ([[PRD-05-05 OCR Service]],
self-hosted). Es un diferenciador declarado en `PRD-01-04 §4.1`, no una
dependencia. Cuando esté, deja de ser deuda y pasa al pitch.

### 6.4 Vigilancia

CONSO pasa de "competidor 3+ años, creciendo" a **objeto de monitoreo continuo**:
pricing, releases y roadmap público. Se revisa por sprint, no por trimestre.

---

## 7. Pricing (reemplaza `PRD-01-03 §5`)

**ARS 2.500 por UF dada de alta, por mes. Un solo plan: Pro.**

- Sin mínimo por edificio.
- Sin descuento por cantidad de edificios ni de consorcios: una organización paga la suma de sus UF.
- Sin tramos ni multiplicadores. La UF vale lo mismo siempre.
- Features premium se cobran aparte (fuera del alcance de esta EPIC).

La unidad de facturación es la **UF dada de alta en el sistema**, no la UF del
edificio en el papel. El precio escala solo con lo que el admin efectivamente
carga — el onboarding parcial es barato y crecer es lineal.

### 7.1 Por qué por UF y no por edificio

El vault rechazaba el por-UF porque "penaliza edificios grandes". El argumento
está invertido para nuestro mercado: el promedio en CABA es **13,1 UF por
consorcio** y el **71% tiene menos de 10 UF** (`PRD-01-01 §1.1`). El por-UF nos
hace más baratos en la enorme mayoría del mercado y solo más caros arriba de ~25 UF.

| Tamaño | ConsorcIA @2.500/UF | CONSO @2.950/UF | Adminia (flat) | ConsorcioAbierto @800-1.400/UF |
|---|---|---|---|---|
| 10 UF (71% del mercado) | **25.000** | 29.500 | 55.000-70.000 | 8.000-14.000 |
| 13 UF (promedio CABA) | **32.500** | 38.350 | 55.000-70.000 | 10.400-18.200 |
| 30 UF | **75.000** | 88.500 | 55.000-70.000 | 24.000-42.000 |
| 60 UF | **150.000** | 177.000 | 100.000+ (Octopus) | 48.000-84.000 |

**Posicionamiento resultante:** ~15% por debajo de CONSO en todo el rango,
sensiblemente más barato que Adminia en el 85% del mercado, y **más caro que
ConsorcioAbierto siempre**. Esto es deliberado y consistente con `PRD-01-04 §6`:
contra ConsorcioAbierto competimos en valor, no en precio.

### 7.2 Implicancia para la landing

Al estar en la banda de CONSO, el precio **no es el argumento de venta** — es
higiene. La sección de precio existe para no perder al lead que busca la cifra,
no para convencerlo. La conversión la hacen las secciones 1-3.

### 7.3 Consecuencia sobre el vault: desaparece el plan Starter gratis

`PRD-01-01 §2.3` y `PRD-01-03 §1.1` definían un **Starter gratis hasta 10 UF**
como anzuelo explícito para el 71% del mercado con menos de 10 UF
(`PRD-01-03 §5.1` principio 2). Con un solo plan Pro y sin mínimo, ese anzuelo
deja de existir: un consorcio de 8 UF pasa de pagar $0 a pagar ARS 20.000.

No es urgente —la beta va gratis igual (`PRD-01-03 §6.1`)— pero hay que decidirlo
antes de publicar precios: **o el Starter vuelve como plan de entrada, o la
estrategia de captura del segmento chico cambia.** La landing no puede mostrar
una tabla de precios que contradiga la decisión.

### 7.4 Fuera de alcance

La estructura de features premium cobrables aparte no se define en esta EPIC.

---

## 8. Standby: el inquilino como actor independiente

Diferido por D2. Se retoma como EPIC o PRD propio, no acá. Lo que hay que
resolver antes de construirlo:

1. ¿Qué entidad es un habitante sin organización? Hoy todo cuelga de
   `organizacion_id` (Regla 1 del ROADMAP: ninguna query sin `organizacion_id`).
   Un usuario sin organización rompe ese invariante.
2. ¿Su carga alimenta el benchmarking (moat de datos de `PRD-01-04 §4.2`)?
3. ¿Cómo migra cuando su edificio contrata una organización que usa ConsorcIA?
4. Ley 25.326 sobre datos cargados cuando no había consorcio detrás.

Depende de OCR (F2) y del módulo de gestión personal (F3). No hay nada que
prometer hasta entonces.

---

## 9. Decisión técnica pendiente: dónde vive la landing

El frontend es una SPA Vite + React 19 en JS (`app/frontend`), sin SSR. Una
landing dentro de la SPA tiene SEO pobre, y el content marketing es canal
declarado en `PRD-01-03 §4`.

| Opción | Pro | Contra |
|---|---|---|
| **A. Prerender de rutas públicas en la SPA actual** (recomendada) | Un solo deploy, un solo design system (shadcn ya configurado), cero infra nueva | Requiere plugin de prerender |
| **B. Sitio estático separado (Astro)** | Mejor SEO y Core Web Vitals, independiente del ciclo de release | Segundo deploy, design system duplicado |
| **C. Dentro de la SPA sin prerender** | Lo más rápido | SEO malo; contradice el canal de content marketing |

**Recomendación: A.** El volumen de contenido de la v1 no justifica un segundo
stack. Si el blog crece, se migra a B con el contenido ya escrito.

---

## 10. Desglose de tareas

**Lote A — Fundación (bloquea todo)**

- `L-01` Implementar el enfoque técnico de §9 (prerender de rutas públicas).
- `L-02` Rutas públicas sin auth, con layout de marketing propio.
- `L-03` Tabla `leads` + `POST /api/leads` con rate limiting y anti-spam. Campos: email, público (`admin|consorcio|propietario`), cantidad de edificios, cantidad de UF, origen/UTM, consentimiento Ley 25.326.
- `L-04` Módulo de copy centralizado (no strings sueltos en JSX).

**Lote B — Landing principal**

- `L-05` Hero + CTA de beta.
- `L-06` Sección de migración invertida.
- `L-07` Timeline del workflow end-to-end, con el cobro destacado (§6.2).
- `L-08` Las 3 cards de configuración como router.
- `L-09` Transparencia + IA con límite + compliance.
- `L-10` Sección de precio por UF con calculadora simple (UF → precio mensual).
- `L-11` Sección de visión (benchmarking, gestión personal, fondo de reserva con rendimiento) sin CTA. El copy del fondo de reserva requiere revisión humana: no puede prometer rendimientos ni sugerir que ya esté disponible.

**Lote C — Landings por público**

- `L-12` `/administradoras` — única con CTA de demo.
- `L-13` `/consorcios` — copy revisado por humano antes de publicar (§5).
- `L-14` `/propietarios` — waitlist.

**Lote D — Operación del lead**

- `L-15` Formulario de captura con validación, errores y confirmación.
- `L-16` Notificación interna de lead nuevo (email; AgentMail post-beta).
- `L-17` Vista de leads en el backoffice, respetando scope de organización.

**Lote E — Calidad y descubribilidad**

- `L-18` Metadata, Open Graph, sitemap, robots, canonical por página.
- `L-19` Accesibilidad WCAG en las 3 páginas + home.
- `L-20` Responsive/mobile.
- `L-21` E2E Playwright: recorrido de cada público hasta lead persistido.
- `L-22` Analítica de conversión por público y por sección.

---

## 11. Criterios de aceptación

1. Las 4 páginas (home + 3 públicos) cargan sin auth y sin exponer el backoffice.
2. Ningún copy promete en presente una feature no construida (auditoría manual contra el Estado de Implementación).
3. **Ninguna página menciona al inquilino autosuficiente.**
4. El copy del fondo de reserva con rendimiento no promete rendimientos, no afirma disponibilidad y no sugiere respaldo legal.
5. Un lead de cada uno de los 3 públicos queda persistido con origen y consentimiento.
6. La calculadora de precio devuelve UF × 2.500 exacto, sin mínimo, sin tramos y sin descuentos por cartera.
7. Metadata y Open Graph correctos; el sitemap las lista.
8. Accesibilidad y mobile OK en las 4 páginas.
9. E2E verde para los 3 recorridos.
10. El copy vive en un módulo iterable sin tocar componentes.
11. La landing no rompe el invariante de `organizacion_id`.

---

## 12. Métricas a instrumentar

| Métrica | Por qué |
|---|---|
| Leads por público | Valida si el ángulo B2C tracciona o si todo es B2B |
| **UF totales representadas por los leads de admin** | Con pricing por UF, la UF es la unidad de revenue. Un lead de 200 UF vale 20x uno de 10. |
| Leads de admin por cantidad de edificios | Mide tamaño de cartera, que es lo que predice el LTV de organización |
| Interacción con la calculadora de precio | Si la usan y no convierten, el precio duele; si no la tocan, el precio no es el freno |
| Scroll depth hasta precio | Si nadie llega, está muy abajo |
| Tráfico `/consorcios` → leads | Mide si la palanca de presión funciona o es ruido |

---

*Discovery cerrado. Para activar: actualizar `PRD-01-01` y `PRD-01-03` con el pricing por UF, crear `PRD-01-05`, y convertir los lotes en cards de `docs/proposals/`.*
