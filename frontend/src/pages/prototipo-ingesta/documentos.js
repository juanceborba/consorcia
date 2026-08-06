// Catálogo de documentos del prototipo (iteración 5: multi-documento).
// Simula la cola del drop: 5 comprobantes reales del corpus, cada uno con
// su PDF y sus posiciones pre-extraídas (pdf-inspector, app/tmp/prototipo-b2b4).
export const DOCUMENTOS = [
  {
    id: 'epe',
    nombre: 'epe-santa-fe-0f02d25c….pdf',
    archivo: '/prototipo/factura-epe.pdf',
    posiciones: '/prototipo/posiciones.json',
  },
  {
    id: 'gas',
    nombre: 'gas-santafe-F8160338919.pdf',
    archivo: '/prototipo/factura-gas.pdf',
    posiciones: '/prototipo/posiciones-gas.json',
  },
  {
    id: 'agua',
    nombre: 'aguas-santafesinas-download1.pdf',
    archivo: '/prototipo/factura-agua.pdf',
    posiciones: '/prototipo/posiciones-agua.json',
  },
  {
    id: 'personal',
    nombre: 'telefonia-personal-04960-91527855.pdf',
    archivo: '/prototipo/factura-personal.pdf',
    posiciones: '/prototipo/posiciones-personal.json',
  },
  {
    id: 'afip',
    nombre: '20275394069_01_0003_00050876 (1).Pdf',
    archivo: '/prototipo/factura-afip.pdf',
    posiciones: '/prototipo/posiciones-afip.json',
  },
];
