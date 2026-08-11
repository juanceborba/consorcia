// services/docproc/formato.js — Sniffing de formato por magic bytes
// (PRD-05-08 §5.1: nunca por extensión ni por MIME del cliente — hay un
// `.Pdf` con mayúscula en el corpus y un `.pdf` que en realidad era JPEG).

const MAGIA = [
  { formato: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { formato: 'jpeg', bytes: [0xff, 0xd8, 0xff] },
  { formato: 'png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  // Los formatos office modernos (docx/xlsx/pptx) son ZIP: PK\x03\x04.
  // anydoc distingue la familia interna por contenido.
  { formato: 'zip-office', bytes: [0x50, 0x4b, 0x03, 0x04] },
];

export function detectarFormato(buffer) {
  for (const { formato, bytes } of MAGIA) {
    if (bytes.every((b, i) => buffer[i] === b)) return formato;
  }
  return null;
}

export const esImagen = (formato) => formato === 'jpeg' || formato === 'png';
