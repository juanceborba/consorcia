// pages/ingesta/numeros.js — Importes argentinos (mismas reglas que
// docproc/pares.js en el backend: miles con punto, decimales con coma,
// enmascarado con `*`, y el formato AFIP con punto decimal).

// "$*65.153,11" / "$**130.306,21" → 65153.11 / 130306.21
// "1460000.00" (AFIP) → 1460000
export function parseImporte(s) {
  const str = String(s).trim();
  if (str.includes(',')) return Number.parseFloat(str.replace(/[$*.\s]/g, '').replace(',', '.'));
  return Number.parseFloat(str.replace(/[$*\s]/g, ''));
}

// 130306.21 → "$130.306,21"
export function formatearImporte(n) {
  const [ent, dec] = n.toFixed(2).split('.');
  return `$${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}

// "$*65.153,10" → "$65.153,10" (el emisor enmascara con '*').
export function importeLimpio(importe) {
  return importe?.replace(/\*+/g, '') ?? '';
}
