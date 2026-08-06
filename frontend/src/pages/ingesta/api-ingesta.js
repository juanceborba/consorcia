// pages/ingesta/api-ingesta.js — Llamadas de la Mesa de Ingesta (S5-B).
// El upload es multipart (no pasa por api.post, que es JSON); sigue el mismo
// patrón que api.descargar para el 401: un único refresh y reintento.
import { ApiError } from '@/lib/api';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth.store';

const API_URL = import.meta.env.VITE_API_URL;

async function fetchMultipart(path, form, reintentado = false) {
  const { accessToken } = useAuthStore.getState();
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    body: form,
  });
  if (res.status === 401 && !reintentado) {
    const renovado = await useAuthStore.getState().refresh();
    if (renovado) return fetchMultipart(path, form, true);
    throw new ApiError(401, 'UNAUTHORIZED', 'Sesión expirada, volvé a ingresar');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error?.code,
      data?.error?.message,
      data?.error ?? null,
    );
  }
  return data;
}

// POST /api/edificios/:id/ingesta/documentos — sube y procesa (sincrónico,
// S5-A decisión 1). 201 → { importacionId, sobre }; 200 → { duplicado, previa }.
export async function subirDocumento(edificioId, archivo, { forzar = false } = {}) {
  const form = new FormData();
  form.append('archivo', archivo);
  return fetchMultipart(
    `/api/edificios/${edificioId}/ingesta/documentos${forzar ? '?forzar=true' : ''}`,
    form,
  );
}

export const getImportacion = (id) => api.get(`/api/ingesta/${id}`);
export const getSugerencias = (id) => api.get(`/api/ingesta/${id}/sugerencias`);
export const confirmarImportacion = (id, body) =>
  api.post(`/api/ingesta/${id}/confirmar`, body);
