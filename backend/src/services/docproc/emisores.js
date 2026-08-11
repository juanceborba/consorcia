// services/docproc/emisores.js — KB semilla de emisores (EPIC-02 §3.1, §10).
// Cada emisor declara: señales de detección (keywords), destino, datos del
// proveedor, áreas con anclas (+ bandaX / fin / xMin), estrategia de
// vencimientos y gate del paso Revisar. Agregar un emisor nuevo no toca
// la mesa: es una entrada más en este mapa.
//
// Formatos de importe observados en el corpus (PRD-05-08 §6, §8.3):
//   EPE/Agua:  $*65.153,11  $****5.413,24   (enmascarado con *)
//   Personal:  $ 252.920,22  69.129,51  y máscara pura "$ **********"
//   Gas:       4.976,37  (sin $, sin máscara)
//   AFIP:      1460000.00  (punto decimal, sin miles, sin $)

export const RE_FECHA = /\d{2}\/\d{2}\/\d{4}/;
// Valor puro: el ítem ES un importe. Formatos del corpus: enmascarado con *
// ("$*65.153,11"), con $ ("$ 252.920,22"), con miles ("4.976,37"), plano sin
// miles ("4593540,23" — el layout AFIP/ARCA no separa miles) y AFIP con punto
// decimal ("1460000.00", con ≥3 dígitos enteros para no confundir "2.00").
export const RE_VALOR_PURO =
  /^\s*\$?\s*\*+\s*\d{1,3}(\.\d{3})+,\d{2}\s*$|^\s*\$?\s*\d{1,3}(\.\d{3})+,\d{2}\s*$|^\s*\$\s?\d+,\d{2}\s*$|^\s*\d{3,}\.\d{2}\s*$|^\s*\d{2,},\d{2}\s*$/;
// Valor embebido en un texto mayor ("Importe Básico : $****85.549,38").
export const RE_VALOR = /\$\s?\*+\s*\d{1,3}(\.\d{3})+,\d{2}|\$\s?\d{1,3}(\.\d{3})*,\d{2}|\d{3,}\.\d{2}/;
// Máscara pura sin dígitos ("$ **********"): NO es candidato (§8.3 regla 4 —
// el cupón enmascarado nunca gana contra el detalle).
export const RE_MASCARA = /^\s*\$?\s*\*+\s*$/;

// Label-valor genérico para tipologías nuevas (§10.2): el juego mínimo de
// formulario que tiene todo comprobante AFIP estándar. La ocurrencia
// "primera" es la del emisor (está arriba; la del cliente va después).
// Declarado antes de EMISORES porque las entradas de la familia AFIP lo
// referencian como su `camposProveedor`.
export const CAMPOS_GENERICOS_AFIP = [
  { campo: 'razonSocialEmisor', label: 'Razón Social' },
  { campo: 'cuit', label: 'CUIT' },
  { campo: 'condicionIva', label: 'Condición frente al IVA' },
  { campo: 'ingBrutos', label: 'Ingresos Brutos' },
  { campo: 'domicilio', label: 'Domicilio Comercial' },
  { campo: 'email', label: 'E-Mail' },
  { campo: 'telefono', label: 'Teléfono' },
  { campo: 'fechaEmision', label: 'Fecha de Emisión' },
];

// Condición frente al IVA NORMALIZADA (AFIP/ARCA): cada comprobante la
// escribe distinto ("IVA Responsable Inscripto", "Responsable Inscripto",
// "Resp.Inscripto", "Monotributo", "CF") y el Proveedor la persiste canónica.
// El orden importa: "no inscripto" antes que "inscripto".
export const CONDICIONES_IVA = [
  'responsable_inscripto',
  'responsable_no_inscripto',
  'monotributo',
  'exento',
  'no_responsable',
  'consumidor_final',
];

export function normalizarCondicionIva(texto) {
  const t = String(texto ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
  if (/no inscripto/.test(t)) return 'responsable_no_inscripto';
  if (/inscripto/.test(t)) return 'responsable_inscripto';
  if (/monotribut/.test(t)) return 'monotributo';
  if (/exento/.test(t)) return 'exento';
  if (/no responsable/.test(t)) return 'no_responsable';
  if (/consumidor final|\bcf\b/.test(t)) return 'consumidor_final';
  return null; // forma desconocida: se guarda null, nunca se inventa (§8.3)
}

export const EMISORES = {
  epe: {
    id: 'epe',
    nombre: 'EPE — Empresa Prov. de Energía',
    cuit: '30-54578816-7',
    keywords: ['empresa provincial de la energia'],
    destino: 'factura-servicio',
    proveedorAccion: 'ninguna', // ya existe (§3.6)
    rubro: 'Luz y fuerza motriz',
    subrubro: 'Energía eléctrica',
    evidenciaHistorial: '✓ últimas 6 de EPE, unánime',
    comprobanteResumen: 'Factura B · 0006-99376541 · emisión 29/08/2025',
    periodoResumen: '12/06 – 12/08/2025',
    estrategiaVencimiento: 'pares', // pares misma-fila → plan de cuotas (§3.7)
    gate: 'plan',
    areas: [
      {
        id: 'emisor',
        etiqueta: 'Quién factura',
        anclas: [{ texto: 'EMPRESA PROVINCIAL', ocurrencias: 'primera' }],
      },
      {
        id: 'comprobante',
        etiqueta: 'Comprobante',
        anclas: [{ texto: 'FECHA DE EMISION', ocurrencias: 'primera' }],
      },
      {
        id: 'periodo',
        etiqueta: 'Período y consumo',
        anclas: [{ texto: 'Período de Consumo', ocurrencias: 'primera' }],
      },
      {
        id: 'vencimientos',
        etiqueta: 'Vencimientos',
        tipo: 'lista-de-pares',
        estructura: 'cuotas',
        bandaX: [280, Infinity],
        anclas: [
          { texto: 'Fecha de Vencimiento', ocurrencias: 'primera' },
          { texto: 'Vencimiento con Recargo', ocurrencias: 'todas' },
        ],
        fin: 'Fecha de vencimiento próxima',
      },
      {
        id: 'detalle',
        etiqueta: 'Detalle de facturación',
        tipo: 'lista-de-pares',
        colapsado: true,
        bandaX: [280, Infinity],
        anclas: [{ texto: 'Detalle de Facturación', ocurrencias: 'primera' }],
      },
    ],
  },

  'litoral-gas': {
    id: 'litoral-gas',
    nombre: 'Litoral Gas S.A.',
    cuit: '30-65786633-0',
    keywords: ['litoral gas'],
    destino: 'factura-servicio',
    proveedorAccion: 'ninguna',
    rubro: 'Gas',
    subrubro: 'Gas natural',
    evidenciaHistorial: '✓ últimas 4 de Litoral Gas, unánime',
    comprobanteResumen: 'Factura B · 0081-60338919 · emisión 03/07/2026',
    periodoResumen: '04/2026',
    // Un solo vencimiento, sin recargo declarado: "TOTAL A PAGAR hasta el
    // 10/08/2026 … 4.976,37". La trampa (F.Vto. del CESP, 07/07/2026) no es
    // candidata: no convive con un importe en la misma fila.
    estrategiaVencimiento: 'unico',
    gate: 'vencimiento',
    areas: [
      {
        id: 'emisor',
        etiqueta: 'Quién factura',
        anclas: [{ texto: 'Litoral Gas S.A.', ocurrencias: 'primera' }],
      },
      {
        id: 'comprobante',
        etiqueta: 'Comprobante',
        anclas: [{ texto: 'NUMERO:', ocurrencias: 'primera' }],
      },
      // Vencimientos virtual: el par (fecha, monto) sale del finder global
      // (vencimientoUnico), no de una banda — el layout de gas es un
      // ensalada de glifos concatenados que no se presta a anclas finas.
      { id: 'vencimientos', etiqueta: 'Vencimiento', virtual: true },
      // Sin área detalle: el detalle de gas viene con glifos rotos y columnas
      // concatenadas; queda en "sin clasificar" (extracción parcial, §8).
    ],
  },

  aguas: {
    id: 'aguas',
    nombre: 'Aguas Santafesinas S.A.',
    cuit: '30-70951414-4',
    keywords: ['aguas santafesinas'],
    destino: 'factura-servicio',
    proveedorAccion: 'ninguna',
    rubro: 'Agua y cloacas',
    subrubro: 'Agua fría',
    evidenciaHistorial: '✓ últimas 6 de Aguas, unánime',
    comprobanteResumen: 'Liquidación "B" 0200-52470984 · emisión 11/12/2025',
    periodoResumen: '2026/01',
    // Dos cuotas, como EPE, pero con otro mecanismo de layout: la fecha y el
    // importe NO comparten fila — hay que agrupar por bloques "CUOTA N".
    estrategiaVencimiento: 'bloques',
    gate: 'plan',
    areas: [
      {
        id: 'emisor',
        etiqueta: 'Quién factura',
        anclas: [{ texto: 'AGUAS SANTAFESINAS', ocurrencias: 'primera' }],
      },
      {
        id: 'comprobante',
        etiqueta: 'Comprobante',
        anclas: [{ texto: 'LIQUIDACIÓN DE SERVICIOS', ocurrencias: 'primera' }],
      },
      {
        id: 'vencimientos',
        etiqueta: 'Vencimientos',
        tipo: 'lista-de-pares',
        estructura: 'cuotas',
        // La columna de vencimientos/importes es la derecha; los cupones del
        // pie repiten "FECHA DE VENCIMIENTO" más a la izquierda — el xMin de
        // la ancla los descarta.
        bandaX: [440, Infinity],
        anclas: [{ texto: 'FECHA DE VENCIMIENTO', ocurrencias: 'todas', xMin: 440 }],
        fin: 'Deuda Vencida',
      },
    ],
  },

  personal: {
    id: 'personal',
    nombre: 'Personal (Telecom)',
    cuit: '30-63945372-8',
    keywords: ['resumen de servicios', 'referente de pago'],
    destino: 'factura-servicio',
    proveedorAccion: 'ninguna',
    rubro: 'Telefonía e internet',
    subrubro: 'Internet y telefonía',
    evidenciaHistorial: '✓ últimas 5 de Personal, unánime',
    comprobanteResumen: 'N° 04960-91527855 · débito automático',
    periodoResumen: '08/2026',
    // El cupón muestra el total enmascarado ("$ **********") y el detalle el
    // real ("$ 252.920,22"): la máscara sin dígitos nunca es candidata.
    estrategiaVencimiento: 'unico',
    notaVencimiento:
      'El cupón muestra el total enmascarado ($ **********); se usa el del detalle (§8.3 regla 4).',
    gate: 'vencimiento',
    areas: [
      {
        id: 'comprobante',
        etiqueta: 'Comprobante',
        anclas: [{ texto: 'Tu Resumen de Servicios', ocurrencias: 'primera' }],
      },
      { id: 'vencimientos', etiqueta: 'Vencimiento', virtual: true },
    ],
  },

  'afip-benitez': {
    id: 'afip-benitez',
    nombre: 'Augusto Javier Benitez',
    cuit: '20-27539406-9',
    keywords: ['augusto javier benitez'],
    destino: 'comprobante-afip',
    // Proveedor nuevo: la acción dinámica es CREAR con los datos del propio
    // documento (§3.6) — razón social, CUIT, domicilio, condición de IVA.
    proveedorAccion: 'crear',
    rubro: null, // sin historial: proveedor nuevo (ámbar en ④)
    subrubro: null,
    evidenciaHistorial: null,
    comprobanteResumen: 'Factura A · 0003-00050876 · emisión 12/11/2024',
    periodoResumen: 'a definir en el registro',
    // Sin vencimiento de pago (solo vencimiento del CAE, que no lo es): lo
    // crítico es el MONTO, que se promueve desde el área de totales.
    estrategiaVencimiento: 'ninguno',
    gate: 'monto',
    // Estrategia label-valor (§3.6): los datos del proveedor nuevo se extraen
    // del propio documento. Razón social y domicilio no tienen label en este
    // layout — quedan del registry (emisor.nombre) y de la carga manual.
    camposProveedor: [
      { campo: 'cuit', label: 'CUIT Nº' },
      { campo: 'condicionIva', label: 'IVA' },
      { campo: 'ingBrutos', label: 'Ing. Brutos' },
      { campo: 'telefono', label: 'Teléfono' },
      { campo: 'email', label: 'E-Mail' },
      { campo: 'fechaEmision', label: 'Fecha' },
    ],
    areas: [
      {
        id: 'comprobante',
        etiqueta: 'Comprobante',
        anclas: [{ texto: 'FACTURA', ocurrencias: 'primera' }],
      },
      {
        id: 'emisor',
        etiqueta: 'Quién factura',
        anclas: [{ texto: 'CUIT Nº', ocurrencias: 'primera' }],
      },
      {
        id: 'cliente',
        etiqueta: 'Cliente',
        anclas: [{ texto: 'Cliente:', ocurrencias: 'primera' }],
      },
      {
        id: 'detalle',
        etiqueta: 'Detalle',
        tipo: 'lista-de-pares',
        colapsado: true,
        anclas: [{ texto: 'Descripción', ocurrencias: 'primera' }],
      },
      {
        id: 'totales',
        etiqueta: 'Totales',
        anclas: [{ texto: 'Subtotal', ocurrencias: 'primera' }],
        fin: 'CAE',
      },
    ],
  },

  inisoft: {
    id: 'inisoft',
    nombre: 'INISOFT S. R. L.',
    cuit: '30-71786628-9',
    keywords: ['inisoft'],
    destino: 'comprobante-afip',
    proveedorAccion: 'ninguna',
    rubro: null, // lo resuelve el historial del edificio (§3.2)
    subrubro: null,
    evidenciaHistorial: null,
    // Layout AFIP/ARCA estándar: vencimiento de pago arriba ("Fecha de Vto.
    // para el pago") e importe total abajo — los finders agnósticos lo
    // resuelven; las áreas por anclas quedan para cuando se aprendan (§10.3).
    estrategiaVencimiento: 'unico',
    gate: 'vencimiento',
    camposProveedor: CAMPOS_GENERICOS_AFIP,
    areas: [],
  },
};

// Detección por palabras clave sobre el texto completo del documento
// (simula la señal "CUIT de prestadora conocida / palabras clave" del §3.1).
// Normaliza acentos y espacios: el PDF de EPE trae "ENERGÍA" con tilde.
export function detectarEmisor(items) {
  const texto = items
    .map((it) => it.texto)
    .join(' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ');
  for (const emisor of Object.values(EMISORES)) {
    const keywords = emisor.keywords.map((k) =>
      k.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, ''),
    );
    if (keywords.every((k) => texto.includes(k))) return emisor;
  }
  return null;
}

// Tipología por señales estructurales, sin emisor conocido (EPIC-02 §10.2
// camino 2). La familia AFIP/ARCA se reconoce por sus marcas legales: CAE,
// condición frente al IVA y punto de venta están en todo comprobante
// electrónico, venga del emisor que venga.
export function detectarTipologia(items) {
  const texto = items
    .map((it) => it.texto)
    .join(' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ');
  if (/cae\s*n/.test(texto) && texto.includes('condicion frente al iva')) {
    return 'comprobante-afip';
  }
  return null;
}

export const DESTINOS = {
  'factura-servicio': { id: 'factura-servicio', etiqueta: 'Factura de servicio', crea: 'un Gasto' },
  'comprobante-afip': { id: 'comprobante-afip', etiqueta: 'Comprobante AFIP', crea: 'un Gasto + 1 proveedor nuevo' },
};
