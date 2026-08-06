// services/ingesta/registry/destinos.js — Registry de destinos como dato
// (EPIC-02 §3.1). Cada tipología declara qué entidades crea, qué campos
// requiere la confirmación y qué resolver las sugiere. Agregar un destino
// nuevo no toca la mesa ni la ruta: es una entrada más en este mapa.
//
// Los campos con `resuelve` se SUGIEREN en GET /sugerencias (A7); la
// confirmación re-valida todo en el servidor (EPIC-02 §3.5: nunca confiar
// en el cliente).

export const DESTINOS = {
  'factura-servicio': {
    id: 'factura-servicio',
    etiqueta: 'Factura de servicio',
    crea: [
      { entidad: 'Gasto', principal: true },
      { entidad: 'Proveedor', siNoExiste: true },
      { entidad: 'Documento', siempre: true, tipo: 'FACTURA' },
    ],
    campos: [
      { name: 'proveedorId', critico: true, resuelve: 'porCuit' },
      { name: 'monto', critico: true, formato: 'decimal' },
      { name: 'fechaGasto', critico: true, formato: 'fecha' },
      { name: 'periodo', critico: true, formato: 'periodo' },
      { name: 'rubroId', critico: true, resuelve: 'porHistorialDelProveedor' },
      { name: 'categoria', critico: false, default: 'A' },
      { name: 'esOrdinario', critico: false, default: true },
    ],
  },
  'comprobante-afip': {
    id: 'comprobante-afip',
    etiqueta: 'Comprobante AFIP',
    crea: [
      { entidad: 'Gasto', principal: true },
      { entidad: 'Proveedor', siNoExiste: true },
      { entidad: 'Documento', siempre: true, tipo: 'FACTURA' },
    ],
    campos: [
      { name: 'proveedorId', critico: true, resuelve: 'porCuit' },
      { name: 'monto', critico: true, formato: 'decimal' },
      { name: 'fechaGasto', critico: true, formato: 'fecha' },
      { name: 'periodo', critico: true, formato: 'periodo' },
      { name: 'rubroId', critico: true, resuelve: 'porHistorialDelProveedor' },
      { name: 'categoria', critico: false, default: 'A' },
      { name: 'esOrdinario', critico: false, default: true },
    ],
  },
};

export function destinoDe(id) {
  return DESTINOS[id] ?? null;
}
