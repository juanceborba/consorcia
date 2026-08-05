---
title: "PRD-05-07: Cresium (Banking API)"
description: "Análisis de la integración con Cresium como riel bancario para cobro de expensas con CVU dedicado por unidad, conciliación determinística por webhook y orquestación de autorización de pagos. Fase posterior — no se implementa en el MVP."
author: "ConsorcIA Team"
date: 2026-08-01
status: "revisión"
priority: "P2"
tags: [cresium, banking, cobranzas, conciliacion, cvu, pagos, integracion, fase-posterior, consorcIA]
outcomes:
  - "Documentar las capacidades reales de la API de Cresium contra el OpenAPI vigente"
  - "Fijar el mapeo de tenancy: ConsorcIA es Partner, cada consorcio es una Company"
  - "Delimitar qué se puede automatizar hoy (cobros) y qué está bloqueado (egresos a terceros)"
  - "Registrar el impacto contable de las retenciones impositivas sobre el depósito"
  - "Identificar las dos preguntas abiertas que condicionan la viabilidad de la integración"
---

# PRD-05-07: Cresium (Banking API)

> **Cresium es el riel bancario candidato para cerrar el gap de cobranzas que deja CONSO.** Su producto de **Pago Único con CVU dedicado** convierte la conciliación de expensas en una operación determinística en lugar de un matching heurístico. **No se implementa en el MVP:** es un wish de fase posterior, con dos preguntas abiertas que condicionan su viabilidad.

- **Estado de la decisión:** analizado, **no aprobado para implementar**.
- **Fuente del análisis:** OpenAPI de producción — `https://api.cresium.app/openapi.json` (Cresium API 0.1.0), relevado el 2026-08-01. La documentación en `docs.cresium.com` es un SPA que no expone contenido a crawlers; el OpenAPI es la fuente canónica.
- **Relación con otros PRDs:** compite/complementa con [[PRD-05-02 MercadoPago]] para el cobro de expensas (S6 del roadmap). **No** reemplaza a [[PRD-05-05 OCR Service]] — el OCR es propio y no se terceriza (ver §8).

---

## 1. Qué es Cresium

Plataforma fintech argentina con API de cuentas, cobros, transferencias y fondos de
inversión. Opera con **CVU** (no es una entidad bancaria: en los payloads aparece
como `bankName: "Cresium"`). Servidor único: `https://api.cresium.app`.

### 1.1 Superficie de la API relevada

| Módulo | Endpoints | Relevancia para ConsorcIA |
|---|---|---|
| **Pagos Únicos V2** | `POST/GET/DELETE /v3/payment-order/` | **Alta** — el núcleo de la propuesta (§3) |
| **CVU / Deposit Address** | `POST /v3/deposit-address/cvu`, `GET`, `PUT`, `DELETE` | **Alta** — emisión de CVUs dedicados |
| **Transacciones** | `GET /v3/transaction/{id}`, `/search`, `POST /preview`, `PUT /confirm/{id}`, `POST /reverse`, `GET /receipt/{id}` | **Alta** — egresos y conciliación por polling |
| **Solicitudes de Firma** | `GET`/`POST`/`PUT /v3/signature-request/` | **Media** — segundo candado de autorización (§5) |
| **Saldos** | `GET /v3/balance/wallets` | Media — saldo del consorcio |
| **Búsqueda de cuentas** | `GET /v3/bank-address/{value}` | Media — resolver CBU/CVU/alias a `toId` |
| **Fondos de Inversión** | `GET /v3/investment-fund/positions` | **Alta como feature premium** (§7) |
| **Cuentas por Cobrar / por Pagar** | `POST /v3/invoice/`, `/invoice/read`, `/payment/`, `/payment/read` | Baja — solapa con nuestro módulo de gastos; el OCR es propio (§8) |

### 1.2 Autenticación

HMAC-SHA256 a nivel Partner. **No acepta JWT.** Cuatro headers obligatorios:

| Header | Contenido |
|---|---|
| `x-api-key` | API Key del Partner |
| `x-company-id` | Company sobre la que opera la request (no entra en la firma) |
| `x-timestamp` | UTC, ISO 8601 con `Z` o epoch ms. **Rechaza requests con más de 60s** |
| `x-signature` | HMAC-SHA256 en Base64 de `{timestamp}\|{METHOD}\|{PATH}\|{BODY}` |

- `PATH` incluye path params **y** query string.
- `BODY` es string vacío (`""`) en GET — no `"null"` ni `"{}"`.
- El Secret va a gestión de secretos, nunca al repo. Se muestra una sola vez.
- Implicancia operativa: **el reloj del servidor debe estar sincronizado** (NTP). Un drift de 60s rompe toda la integración.

---

## 2. Mapeo de tenancy — DECISIÓN TOMADA

Cresium opera con modelo **Partner → N Companies**: una única API Key por Partner,
y el `x-company-id` de cada request define sobre qué cuenta se opera.

> **ConsorcIA es el Partner. Cada consorcio (edificio) es una Company.**

### 2.1 Justificación

1. **Fiduciario:** el consorcio es persona jurídica con CUIT propio y **la plata es del consorcio, no de la administradora**. Una Company por organización mezclaría fondos de consorcios distintos — inaceptable legal y contablemente.
2. **Límite de CVUs:** el límite por defecto es **300 CVUs activos por Company** (ampliable a pedido). Con Company = organización, una administradora de 20 edificios × 13 UF promedio = 260 CVUs, al borde del techo. Con Company = consorcio, 300 CVUs para un promedio de 13,1 UF (`PRD-01-01 §1.1`) es holgadísimo.
3. **Churn:** un consorcio que cambia de administrador se lleva su Company intacta. El churn de edificio —tolerable según `PRD-01-03 §2.3`— no obliga a desarmar nada.

### 2.2 Consecuencia: el mapeo no es 1:1 con nuestro modelo de tenancy

Nuestro modelo es **Organización → Edificio → Unidad → Usuario**. El de Cresium es
**Partner → Company**. La Company se corresponde con el **Edificio/Consorcio**, que
en nuestro modelo es el *segundo* nivel de scope. Toda operación contra Cresium
necesita resolver `edificio_id → cresium_company_id`, y ese mapeo es una tabla nueva.

La `organizacion_id` sigue siendo obligatoria en toda query nuestra (Regla 1 del
ROADMAP), pero **no tiene representación en Cresium**. El aislamiento entre
organizaciones es responsabilidad enteramente nuestra.

### 2.3 Fricción operativa: la asignación de Companies es manual

> Las Companies de los clientes **no se autoasignan** al Partner. Hay que pasarle a
> Cresium el listado de Companies por CUIT o ID y ellos hacen la asignación
> internamente.

Esto es **un paso humano por consorcio, fuera de nuestro control, en el camino
crítico del onboarding**. Con el objetivo de 500 edificios al año 1
(`PRD-01-01 §7`) es un cuello de botella que hay que resolver comercialmente
—SLA de asignación, o un mecanismo de alta por lote— **antes** de prometer la
feature a un cliente.

### 2.4 Endpoints agregados a nivel Partner

Existe un segmento de endpoints a nivel Partner con información consolidada de
todas las Companies asignadas, **no documentado públicamente**. Sería el riel
natural para el dashboard multi-edificio de la administradora. Hay que pedirle la
especificación a Cresium.

---

## 3. El núcleo de la propuesta: CVU dedicado por unidad

### 3.1 Cómo funciona

1. `POST /v3/payment-order/` con `{ paymentOrder: { externalId, amount, title, description, metadata, expiresIn } }`.
2. Cresium emite un **CVU dedicado** para esa orden y lo devuelve en `depositAddress`.
3. Ese CVU se le comunica al propietario junto con su expensa.
4. Cuando entra un depósito a ese CVU, llega el webhook `DEPOSIT` con un objeto `paymentOrder` que trae **nuestro `externalId`**, nuestra `metadata`, el `amountPaid` acumulado y el `status`.
5. Al completarse o vencer la orden, **el CVU se da de baja automáticamente**.

### 3.2 Por qué importa

El `externalId` es nuestro identificador de liquidación/unidad. **El CVU *es* la
clave de conciliación**: no hay matching por monto + fecha + nombre del ordenante,
que es donde toda conciliación bancaria falla. Esto es coherente con el Principio
Rector (`PRD-01-01 §5`): la conciliación pasa a ser determinística, no inferida.

### 3.3 Estados de la orden

| Estado | Significado |
|---|---|
| `NOT_PAID` | Sin depósitos acreditados |
| `PARTIAL` | Acreditado menos que el monto esperado |
| `PAID` | Acreditado el monto esperado o más |
| `EXPIRED` | Venció antes de completarse |

**`PARTIAL` con `amountPaid` acumulado resuelve el pago parcial de expensas de
forma nativa**, que en este negocio es la norma y no la excepción.

### 3.4 Ventaja sobre MercadoPago (`PRD-05-02`)

El propietario **no necesita app, ni escanear un QR, ni registrarse**: transfiere
desde su home banking como transfiere siempre. En un padrón de propietarios de
consorcio —con edad promedio alta— la transferencia bancaria tiene menos fricción
que el QR. Esto no invalida MercadoPago; son rieles complementarios y la decisión
de cuál va primero en S6 queda abierta hasta resolver §6.

---

## 4. Qué se puede automatizar — y qué no

### 4.1 Restricción crítica en egresos: SAME NAME

> `POST /v3/transaction/preview`: **solo se permiten transferencias mismo nombre
> (SAME NAME)**. El titular de la cuenta destino debe coincidir con el de la Company.

**Con Company = consorcio, esto bloquea el pago a proveedores.** No se le puede
transferir al plomero, a la prestadora de servicios ni al encargado por esta vía.
La automatización de egresos —la mitad de la feature premium imaginada— **no está
disponible con la API pública tal como está documentada**.

Hay señales de que los pagos a terceros salen por otro riel: el campo `tag` de
`preview` acepta `SUPPLIER | SALARY | SERVICE | BILL | RENTAL | INSURANCE | LOAN |
INVESTMENT | OTHER`, el payload de transacción incluye un objeto `billPayment`, y
existe un módulo completo de Cuentas por Pagar con `PaymentMethod`
(`CASH | TRANSFER | ECHEQ | OTHER`). **Es la pregunta #1 para Cresium** (§6).

### 4.2 Lo que SÍ habilita SAME NAME: el barrido

La restricción permite exactamente un flujo valioso: **transferir del CVU de
recaudación a la cuenta bancaria del propio consorcio**. La plata no duerme en el
PSP y la recaudación termina donde legalmente corresponde. Es el complemento
natural del cobro por CVU.

### 4.3 Cuadro de situación

| Flujo | Estado | Valor |
|---|---|---|
| Cobro de expensas con CVU dedicado por unidad | ✅ Disponible | Cierra el gap de CONSO |
| Conciliación automática de ingresos por webhook | ✅ Disponible | Elimina el dolor #3 de `PRD-01-01 §1.3` |
| Pagos parciales y saldos a cuenta | ✅ Disponible | Realidad operativa del negocio |
| Barrido del CVU a la cuenta del consorcio | ✅ Disponible | La plata no queda en el PSP |
| Reversión de un depósito | ✅ `POST /v3/transaction/reverse` | Corrección de errores |
| Comprobante de transacción | ✅ `GET /v3/transaction/receipt/{id}` | Respaldo para la rendición de cuentas |
| Saldo del consorcio en tiempo real | ✅ `GET /v3/balance/wallets` | Transparencia hacia el consejo |
| **Pago a proveedores y servicios** | ❓ A confirmar | Bloqueado por SAME NAME (§4.1) |
| Sueldo del encargado | ❓ A confirmar | Existe `PAYROLL_REQUEST` en firmas, pero choca con SAME NAME |

### 4.4 Webhooks: solo hay `DEPOSIT`

> Actualmente **solo se soportan eventos `DEPOSIT`**.

**No hay webhook de egresos.** La conciliación completa es webhook para ingresos +
**polling de `GET /v3/transaction/search`** para todo lo demás. Hay que diseñarlo
así desde el principio: la premisa de "detectar todos los movimientos de ingreso y
egreso por webhook" es incorrecta.

Detalles de implementación:
- Firma del webhook: mismo esquema HMAC que las requests, con `POST` y el path completo de *nuestro* endpoint (incluyendo query params).
- `x-timestamp` en epoch ms; **rechazar requests de más de 5 minutos** (recomendación de Cresium).
- **Reintentos: hasta 5**, con el número en el campo `retry` del payload. Sin política de backoff documentada. Tras 5 fallos el evento **se descarta y se pierde**.
- Consecuencias obligatorias: **idempotencia por `transaction.id`**, y un **job de reconciliación por polling** que detecte los depósitos cuyos webhooks se perdieron. Sin eso, un incidente de 5 reintentos deja expensas cobradas sin registrar.

---

## 5. Orquestación de la autorización de pagos

### 5.1 Lo que ya trae Cresium: Solicitudes de Firma

Permite diferir la confirmación de una transacción hasta que la apruebe un *signer*
designado de la Company:

1. `POST /v3/transaction/preview` → la transacción queda en `PREVIEW`.
2. En vez de confirmar, `POST /v3/signature-request/{type}` con el id de la transacción.
3. Queda en `PENDING` y se notifica a los signers.
4. Cuando un signer aprueba, **la transacción se confirma automáticamente**.

Tipos: `TRANSACTION_REQUEST`, `BULK_REQUEST`, `PAYROLL_REQUEST`.
Estados: `PENDING`, `SIGNED`, `CANCELED`.

### 5.2 El problema

**El signer aprueba desde el Dashboard de Cresium, no vía API.** El administrador
tendría que salir de ConsorcIA para autorizar un pago. Eso rompe la UX y le cede a
Cresium la relación con nuestro usuario.

### 5.3 Diseño decidido: el orquestador es nuestro

- **La política de autorización vive en ConsorcIA.** Es donde está el conocimiento de dominio: que un gasto extraordinario requiere aprobación del consejo (art. 2064 CCyC), que arriba de cierto monto firma el `org_admin`, que el `gestor` no mueve plata solo. Se implementa con [[PRD-05-04 Cerbos RBAC]], que ya está en el stack.
- Cuando la aprobación interna cierra, ConsorcIA llama `preview` + `confirm` directo.
- **`signature-request` queda como segundo candado opcional**, para montos altos o para consorcios que quieran un control bancario independiente del software. Es una feature de confianza, no el default.

Esto mantiene el orquestador como producto propio y a Cresium como riel.

---

## 6. Riesgos y preguntas abiertas

### 6.1 BLOQUEANTE — Viabilidad legal: ¿puede un consorcio operar sus fondos en un PSP?

Cresium es un proveedor de servicios de pago, **no una entidad financiera**. La Ley
941, el CCyC y la normativa provincial tienen exigencias sobre la administración de
fondos del consorcio y la rendición de cuentas.

**Requiere consulta con abogado antes de invertir en la integración.** Si un
consorcio no puede tener su recaudación en un CVU de PSP, la integración se reduce
a "pasarela de cobro con barrido inmediato a la cuenta bancaria del consorcio" — que
sigue teniendo valor, pero es un producto más chico y cambia el pitch.

No se afirma nada en ningún sentido: es una pregunta abierta.

### 6.2 BLOQUEANTE — Pregunta #1 para Cresium: egresos a terceros

¿Cómo se pagan proveedores, servicios y sueldos, dado que `preview` está limitado a
SAME NAME? ¿Cuentas por Pagar es un riel distinto? ¿Existe un producto de pago a
terceros no documentado públicamente?

### 6.3 Impacto contable: las retenciones se descuentan del depósito

En el payload de ejemplo del webhook `DEPOSIT`:

```
totalAmount:  1.420.691,99
AR_CREDIT_TAX:    8.524,15  (FEE)
AR_IIBB_TAX:          0,00  (FEE)
netAmount:    1.412.167,84  (NET_BASE)
```

**El consorcio acredita menos de lo que el propietario transfirió.**

Esto no es un detalle de integración: es un impacto en el motor contable. Si la
liquidación no registra el neto acreditado y el impuesto como gasto, **la expensa
no cierra** y un propietario que pagó el total figura con saldo deudor. Hay que
decidir explícitamente quién absorbe la diferencia (el consorcio como gasto común,
o se le recarga al pagador) y modelarlo en el motor determinístico.

**A verificar:** el tratamiento del impuesto a los créditos y débitos para
consorcios — hay regímenes de exención y alícuotas reducidas que cambian el número.

### 6.4 Otros riesgos

| Riesgo | Mitigación |
|---|---|
| Reloj desincronizado rompe la firma (ventana de 60s) | NTP obligatorio en los hosts; alerta de drift |
| Webhook perdido tras 5 reintentos | Job de reconciliación por polling (§4.4) |
| Límite de 300 CVUs por Company | Holgado con Company = consorcio; monitorear y pedir ampliación |
| Asignación manual de Companies | Negociar SLA o alta por lote antes de vender la feature (§2.3) |
| API en versión `0.1.0` | Versión temprana. Riesgo de breaking changes; pactar política de versionado |
| Dependencia de un proveedor único para la recaudación | Mantener MercadoPago (`PRD-05-02`) como riel alternativo, no descartarlo |
| Secret de Partner compartido entre todas las Companies | Una filtración expone la operación de **todos** los consorcios. Rotación y custodia estricta. |

---

## 7. Fondo de reserva con rendimiento — feature premium

`GET /v3/investment-fund/positions` expone posiciones en fondos de inversión de la
Company.

El **fondo de reserva del consorcio** —ya implementado como `S3-21`— hoy se licúa
con la inflación. Poder invertirlo es, en Argentina, un argumento de asamblea más
que un feature de software. **Ningún competidor del panorama de `PRD-01-04` lo
tiene.**

- **Decisión:** se incorpora al pitch como **feature premium en la sección de visión** de la landing ([[EPIC-01 Landing pública]] §4 y §9), sin CTA, sin fecha y sin afirmaciones sobre rendimientos.
- **Viabilidad legal: sin analizar.** Invertir fondos de un consorcio involucra las facultades del administrador y decisiones de asamblea. Se analiza después.
- No se compromete en ningún material contractual hasta que la viabilidad esté resuelta.

---

## 8. Lo que NO tomamos de Cresium: OCR

Cresium ofrece `POST /v3/invoice/read` y `POST /v3/payment/read` — OCR de facturas
vía `multipart/form-data`, hasta 50 archivos por request.

> **Decisión: no se usa.** El OCR es propio y no se terceriza. Ya está en la
> arquitectura ([[PRD-05-05 OCR Service]]) con `baidu/Unlimited-OCR` self-hosted
> elegido como motor (`PRD-01-01 §6`) y es prioridad de la fase inmediata siguiente.

> ⚠️ **Corrección de estado (2026-08-04).** Este PRD decía "con el servicio
> tecnológico **instalado**". No lo está: `services/ocr/main.py` son 46 líneas de
> scaffold, `POST /parse` devuelve 501 incondicionalmente y el contenedor no corre
> (profile `gpu`, requiere NVIDIA). Relevamiento completo en
> [[PRD-05-08 pdf-inspector]] §6.6. La decisión de no tercerizar **no cambia**, pero
> el argumento "ya lo tenemos" no está disponible todavía: hay que construirlo.

Razones estructurales, además de la decisión de producto: el OCR propio es
self-hosted con costo $0 en tokens, procesa documentos que Cresium no ve (facturas
de servicios, impuestos, expensas de terceros) y es un diferenciador declarado en
`PRD-01-04 §2` — tercerizarlo sería regalar un moat a cambio de ahorrar una fase.

---

## 9. Decisión de fase

> **No se implementa en el MVP ni en S6.** Es un **wish de fase posterior**.

Condiciones para retomarlo:

1. Respuesta de Cresium sobre egresos a terceros (§6.2).
2. Dictamen legal sobre fondos de consorcio en un PSP (§6.1).
3. Definición del tratamiento contable de las retenciones (§6.3).
4. Acuerdo comercial sobre la asignación de Companies a escala (§2.3).

Hasta entonces, **S6 se planifica sobre [[PRD-05-02 MercadoPago]]** según el
roadmap vigente. Este PRD queda en `revisión` como análisis de referencia.

---

## 10. Decisiones de diseño clave

| Decisión | Elección | Justificación |
|---|---|---|
| **Mapeo de tenancy** | Partner = ConsorcIA, Company = consorcio | Fiduciario, límite de CVUs, portabilidad ante churn (§2.1) |
| **Clave de conciliación** | CVU dedicado por orden de pago | Determinística, no heurística. Coherente con el Principio Rector (§3.2) |
| **Orquestador de autorización** | Propio (Cerbos), con `signature-request` como candado opcional | La política es conocimiento de dominio nuestro; el dashboard de Cresium rompe la UX (§5.3) |
| **Conciliación de egresos** | Polling de `/transaction/search` | Solo existe webhook de `DEPOSIT` (§4.4) |
| **OCR** | Propio, no Cresium | Diferenciador declarado, self-hosted, costo $0 (§8) |
| **Fondo de reserva con rendimiento** | Al pitch como visión premium, sin compromiso | Alto valor, viabilidad legal sin analizar (§7) |
| **Fase** | Posterior al MVP | Dos bloqueantes sin resolver (§9) |

---

*Documento relacionado:* [[PRD-05-02 MercadoPago]]
*Documento relacionado:* [[PRD-05-04 Cerbos RBAC]]
*Documento relacionado:* [[PRD-05-05 OCR Service]]
*Documento relacionado:* [[PRD-01-04 Análisis Competitivo]]
*Documento relacionado:* [[PRD-04-10 Benchmarking]]
