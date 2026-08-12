// tests/ingesta-confirmar.test.js — Slice S5-A: sugerencias (resolvers §3.2)
// y confirmación transaccional de la Mesa de Ingesta (EPIC-02 §2.6/§3.5/§5).
//
// Cubre, sobre fixtures reales del corpus:
//   · sugerencias: porCuit (ya existe → acción 'ninguna') y, sin match,
//     'crear' con los datos label-valor del documento;
//   · confirm: crea Gasto + Documento en una transacción, sella la
//     Importación (subidoPor ≠ confirmadoPor) y deja AuditLog;
//   · proveedor nuevo en línea (§3.6), con dedup por CUIT (no se crea dos
//     veces aunque el confirm pida proveedorNuevo otra vez);
//   · historial del edificio: después del primer gasto, el rubro se sugiere
//     unánime con confianza alta;
//   · idempotencia por estado (doble confirm → 409), validación del servidor
//     (sin monto → 400, rubro inexistente → 422) y Cerbos (gestor no confirma).
//
// Mismas fixtures gitignoradas que ingesta.test.js: si faltan, se saltea.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { levantarApp, cerrarApp, cerrarConexiones, apiFetch, login, prisma } from './helpers.js';
import { raizStorage } from '../src/services/almacenamiento.js';

const SUFIJO = randomUUID().slice(0, 8);
const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures', 'ingesta');

async function existeFixtures() {
  try {
    await fs.access(path.join(FIXTURES, 'epe.pdf'));
    return true;
  } catch {
    return false;
  }
}

async function subir(baseUrl, edificioId, archivo, { token, forzar = false } = {}) {
  const buffer = await fs.readFile(path.join(FIXTURES, archivo));
  const form = new FormData();
  form.append('archivo', new Blob([buffer]), archivo);
  const res = await fetch(
    `${baseUrl}/api/edificios/${edificioId}/ingesta/documentos${forzar ? '?forzar=true' : ''}`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }
  );
  return { status: res.status, data: await res.json().catch(() => null) };
}

// Sin fixtures (CI) la suite se saltea ENTERA: cerrar las conexiones que
// los imports ya abrieron o el proceso queda colgado (ver helpers.js).
const HAY_FIXTURES = await existeFixtures();
if (!HAY_FIXTURES) await cerrarConexiones();

describe('ingesta (S5-A): sugerencias y confirmación', { skip: !HAY_FIXTURES }, () => {
  let server;
  let baseUrl;
  let admin;
  let gestor;
  let adminSur; // org B
  let edificioId;
  let rubroId;
  let proveedorEpeId;
  let impEpeId;
  let impAfipId;
  let documentoEpeId;

  before(async () => {
    ({ server, baseUrl } = await levantarApp());
    ({ data: admin } = await login(baseUrl, 'admin@demo.com', 'demo1234'));
    ({ data: adminSur } = await login(baseUrl, 'admin.sur@demo.com', 'demo1234'));

    // Limpieza PREVIA: si una corrida anterior murió a mitad de camino, los
    // proveedores de prueba quedaron vivos y rompen las suposiciones de esta
    // suite (el "acción: crear" espera que el CUIT no exista).
    await prisma.gasto.deleteMany({
      where: { proveedor: { cuit: { in: ['30-54578816-7', '20-27539406-9'] } } },
    });
    await prisma.proveedor.deleteMany({
      where: { cuit: { in: ['30-54578816-7', '20-27539406-9'] } },
    });

    const { data: edificio } = await apiFetch(baseUrl, '/api/edificios', {
      method: 'POST',
      token: admin.accessToken,
      body: {
        nombre: `Edificio Ingesta Confirm ${SUFIJO}`,
        direccion: 'Calle de Prueba 123',
        codigoPostal: 'C1414ABC',
        totalM2: 300,
        fechaInicioAdmin: '2026-07-01',
      },
    });
    edificioId = edificio.id;

    const { data: rubro } = await apiFetch(baseUrl, '/api/rubros', {
      method: 'POST',
      token: admin.accessToken,
      body: { nombre: `Luz y fuerza motriz ${SUFIJO}` },
    });
    rubroId = rubro.id;

    const prov = await apiFetch(baseUrl, '/api/proveedores', {
      method: 'POST',
      token: admin.accessToken,
      body: { razonSocial: 'EPE — Empresa Prov. de Energía', cuit: '30-54578816-7' },
    });
    // El e2e de la mesa pudo haber creado EPE en la org demo antes que esta
    // suite: con CUIT duplicado el alta falla y se reutiliza el existente.
    proveedorEpeId =
      prov.status === 201
        ? prov.data.id
        : (
            await prisma.proveedor.findFirst({
              where: {
                cuit: '30-54578816-7',
                organizacionId: admin.user.organizacionId,
              },
            })
          ).id;

    // El gestor tiene el edificio asignado: puede subir y leer, pero el
    // confirm lo frena Cerbos (§5: subir ≠ confirmar). Login DESPUÉS de la
    // asignación: `edificiosAsignados` se computa al autenticar.
    await prisma.gestorEdificio.create({
      data: { usuarioId: (await prisma.usuario.findUnique({ where: { email: 'gestor@demo.com' } })).id, edificioId },
    });
    ({ data: gestor } = await login(baseUrl, 'gestor@demo.com', 'demo1234'));
  });

  after(async () => {
    const impIds = [impEpeId, impAfipId].filter(Boolean);
    await prisma.auditLog.deleteMany({ where: { tabla: 'importacion', registroId: { in: impIds } } });
    // El confirm ahora aprende (§10.3): las entradas de KB de los CUITs de
    // esta suite también son residuo.
    await prisma.emisorAprendido.deleteMany({
      where: { cuit: { in: ['30-54578816-7', '20-27539406-9'] } },
    });
    await prisma.gasto.deleteMany({ where: { edificioId } });
    await prisma.documento.deleteMany({ where: { edificioId } });
    await prisma.importacion.deleteMany({ where: { edificioId } });
    // Los proveedores/rubro pueden quedar referenciados por gastos creados a
    // mano con la mesa (e2e browser): si hay FK viva, se dejan — son datos
    // demo, no basura de test.
    await prisma.proveedor
      .deleteMany({ where: { cuit: { in: ['30-54578816-7', '20-27539406-9'] } } })
      .catch(() => {});
    await prisma.rubro.deleteMany({ where: { id: rubroId } }).catch(() => {});
    await prisma.gestorEdificio.deleteMany({ where: { edificioId } });
    if (edificioId) await prisma.edificio.delete({ where: { id: edificioId } }).catch(() => {});
    await fs.rm(path.join(raizStorage(), 'ingesta'), { recursive: true, force: true });
    await cerrarApp(server);
  });

  it('sugerencias: el CUIT de EPE ya existe (acción ninguna) y sin historial no hay rubro', async () => {
    const subida = await subir(baseUrl, edificioId, 'epe.pdf', { token: admin.accessToken });
    assert.equal(subida.status, 201);
    impEpeId = subida.data.importacionId;

    const { status, data } = await apiFetch(baseUrl, `/api/ingesta/${impEpeId}/sugerencias`, {
      token: admin.accessToken,
    });
    assert.equal(status, 200);
    assert.equal(data.destino.id, 'factura-servicio');
    assert.equal(data.proveedor.accion, 'ninguna');
    assert.equal(data.proveedor.proveedor.id, proveedorEpeId);
    assert.equal(data.rubro, null); // todavía no hay historial en este edificio
  });

  it('confirm: crea Gasto + Documento en una transacción y sella la auditoría', async () => {
    const { status, data } = await apiFetch(baseUrl, `/api/ingesta/${impEpeId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        concepto: 'EPE — Factura de servicio 0006-99376541',
        campos: {
          proveedorId: proveedorEpeId,
          monto: '130306.21',
          fechaGasto: '2025-08-29',
          periodo: '2025-08',
          rubroId,
        },
        camposEditados: { monto: { maquina: '130306.21', humano: '130306.21', tocado: false } },
      },
    });
    assert.equal(status, 201, JSON.stringify(data));
    assert.equal(data.gasto.monto, '130306.21');
    assert.equal(data.gasto.proveedorId, proveedorEpeId);
    assert.equal(data.entidadesCreadas.length, 2); // Gasto + Documento
    documentoEpeId = data.documento.id;

    // El sello (§5): subidoPor == confirmadoPor acá (mismo usuario), pero
    // ambos quedan registrados; el AuditLog tiene el diff de campos editados.
    const imp = await prisma.importacion.findUnique({ where: { id: impEpeId } });
    assert.equal(imp.estado, 'confirmada');
    assert.equal(imp.confirmadoPor, admin.user.id);
    assert.ok(imp.confirmadoAt);
    assert.deepEqual(imp.entidadesCreadas.map((e) => e.entidad).sort(), ['Documento', 'Gasto']);

    const audit = await prisma.auditLog.findFirst({
      where: { tabla: 'importacion', registroId: impEpeId },
    });
    assert.ok(audit, 'falta el AuditLog de la confirmación');
    assert.equal(audit.usuarioId, admin.user.id);

    const documento = await prisma.documento.findFirst({ where: { edificioId } });
    assert.equal(documento.tipo, 'FACTURA');
    assert.ok(documento.textoExtraido.length > 1000, 'el Documento no guardó el texto extraído');
    // El binding (EPIC-02): el comprobante queda vinculado al gasto que
    // originó — referencia permanente desde el listado y el form de edición.
    assert.equal(documento.gastoId, data.gasto.id);
  });

  it('el comprobante bindeado se lee con auth: 200 propio, 404 otra org', async () => {
    // El gasto viaja en el listado con sus documentos (lo consume el form).
    const { data: lista } = await apiFetch(
      baseUrl,
      `/api/edificios/${edificioId}/gastos?periodo=2025-08&page=1&limit=10`,
      { token: admin.accessToken }
    );
    const fila = lista.data.find((g) => g.documentos?.length > 0);
    assert.ok(fila, 'el listado de gastos no trajo el documento bindeado');
    assert.equal(fila.documentos[0].id, documentoEpeId);

    // Streaming del archivo original (inline, con el Bearer).
    const res = await fetch(`${baseUrl}/api/documentos/${documentoEpeId}/archivo`, {
      headers: { Authorization: `Bearer ${admin.accessToken}` },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    const bytes = await res.arrayBuffer();
    assert.ok(bytes.byteLength > 10_000, 'el archivo vino vacío');

    // El gestor tiene el edificio asignado: también lo lee (documento.yaml).
    const resGestor = await fetch(`${baseUrl}/api/documentos/${documentoEpeId}/archivo`, {
      headers: { Authorization: `Bearer ${gestor.accessToken}` },
    });
    assert.equal(resGestor.status, 200);
    await resGestor.arrayBuffer();

    // Otra organización → 404 (aislamiento, mismo criterio que importación).
    const resB = await fetch(`${baseUrl}/api/documentos/${documentoEpeId}/archivo`, {
      headers: { Authorization: `Bearer ${adminSur.accessToken}` },
    });
    assert.equal(resB.status, 404);
    await resB.arrayBuffer();
  });

  it('historial: después del primer gasto, el rubro se sugiere unánime (confianza alta)', async () => {
    const segunda = await subir(baseUrl, edificioId, 'epe.pdf', {
      token: admin.accessToken,
      forzar: true,
    });
    const { status, data } = await apiFetch(
      baseUrl,
      `/api/ingesta/${segunda.data.importacionId}/sugerencias`,
      { token: admin.accessToken }
    );
    assert.equal(status, 200);
    assert.equal(data.rubro.rubroId, rubroId);
    assert.equal(data.rubro.confianza, 'alta');
    assert.match(data.rubro.evidencia, /unánime/);
  });

  it('idempotencia: el doble confirm responde 409 y no duplica el gasto', async () => {
    const { status, data } = await apiFetch(baseUrl, `/api/ingesta/${impEpeId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        campos: {
          proveedorId: proveedorEpeId,
          monto: '130306.21',
          fechaGasto: '2025-08-29',
          periodo: '2025-08',
          rubroId,
        },
      },
    });
    assert.equal(status, 409);
    assert.equal(data.error.code, 'IMPORTACION_YA_CONFIRMADA');
    const gastos = await prisma.gasto.count({ where: { edificioId } });
    assert.equal(gastos, 1);
  });

  it('AFIP: sugiere crear proveedor con los datos del documento y el confirm lo crea en línea', async () => {
    const subida = await subir(baseUrl, edificioId, 'afip.pdf', { token: admin.accessToken });
    impAfipId = subida.data.importacionId;

    const sug = await apiFetch(baseUrl, `/api/ingesta/${impAfipId}/sugerencias`, {
      token: admin.accessToken,
    });
    assert.equal(sug.data.proveedor.accion, 'crear');
    assert.equal(sug.data.proveedor.cuit, '20-27539406-9');
    assert.equal(sug.data.proveedor.datosDelDocumento.condicionIva.valor, 'Responsable Inscripto');

    const { status, data } = await apiFetch(baseUrl, `/api/ingesta/${impAfipId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        campos: {
          monto: '1766600.00',
          fechaGasto: '2024-11-12',
          periodo: '2024-11',
          rubroId,
        },
        proveedorNuevo: {
          razonSocial: 'Augusto Javier Benitez',
          cuit: '20-27539406-9',
          condicionIva: 'responsable_inscripto',
          email: 'rominabenitezbelen@gmail.com',
          telefono: '3416-651974',
          direccion: 'COULIN 2086 - (2000) ROSARIO',
        },
      },
    });
    assert.equal(status, 201, JSON.stringify(data));
    assert.equal(data.proveedor.cuit, '20-27539406-9');
    // El alta en línea persiste TODOS los datos del documento (§3.6), con la
    // condición frente al IVA NORMALIZADA (código AFIP, no el texto crudo).
    assert.equal(data.proveedor.condicionIva, 'responsable_inscripto');
    assert.equal(data.proveedor.email, 'rominabenitezbelen@gmail.com');
    assert.equal(data.proveedor.telefono, '3416-651974');
    assert.equal(data.proveedor.direccion, 'COULIN 2086 - (2000) ROSARIO');
    assert.equal(data.entidadesCreadas.length, 3); // Gasto + Documento + Proveedor
  });

  it('dedup: proveedorNuevo con un CUIT ya existente reutiliza, no duplica', async () => {
    const otra = await subir(baseUrl, edificioId, 'afip.pdf', {
      token: admin.accessToken,
      forzar: true,
    });
    const { status } = await apiFetch(baseUrl, `/api/ingesta/${otra.data.importacionId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        campos: { monto: '1766600.00', fechaGasto: '2024-11-12', periodo: '2024-11', rubroId },
        proveedorNuevo: { razonSocial: 'Augusto Javier Benitez', cuit: '20-27539406-9' },
      },
    });
    assert.equal(status, 201);
    const cantidad = await prisma.proveedor.count({ where: { cuit: '20-27539406-9' } });
    assert.equal(cantidad, 1);
  });

  it('el servidor re-valida: sin monto → 422, rubro inexistente → 422', async () => {
    const subida = await subir(baseUrl, edificioId, 'afip.pdf', {
      token: admin.accessToken,
      forzar: true,
    });
    const sinMonto = await apiFetch(baseUrl, `/api/ingesta/${subida.data.importacionId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        campos: { fechaGasto: '2024-11-12', periodo: '2024-11', rubroId },
        proveedorNuevo: { razonSocial: 'X' },
      },
    });
    assert.equal(sinMonto.status, 422); // zod: VALIDACION_FALLIDA (convención del proyecto)

    const rubroMalo = await apiFetch(baseUrl, `/api/ingesta/${subida.data.importacionId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        campos: {
          monto: '100.00',
          fechaGasto: '2024-11-12',
          periodo: '2024-11',
          rubroId: randomUUID(),
        },
        proveedorNuevo: { razonSocial: 'X' },
      },
    });
    assert.equal(rubroMalo.status, 422);
    assert.equal(rubroMalo.data.error.code, 'RUBRO_INVALIDO');
  });

  it('Cerbos: el gestor sube y lee, pero NO confirma (§5)', async () => {
    const subida = await subir(baseUrl, edificioId, 'gas.pdf', { token: gestor.accessToken });
    assert.equal(subida.status, 201); // subir sí (importacion: create)

    const lectura = await apiFetch(baseUrl, `/api/ingesta/${subida.data.importacionId}`, {
      token: gestor.accessToken,
    });
    assert.equal(lectura.status, 200); // leer sí

    const confirm = await apiFetch(baseUrl, `/api/ingesta/${subida.data.importacionId}/confirmar`, {
      method: 'POST',
      token: gestor.accessToken,
      body: {
        campos: {
          proveedorId: proveedorEpeId,
          monto: '4976.37',
          fechaGasto: '2026-07-03',
          periodo: '2026-07',
          rubroId,
        },
      },
    });
    assert.equal(confirm.status, 403); // confirmar no (importacion: confirm)
  });

  it('deshacer: revierte la confirmación (borrador + gasto borrado) y el re-confirm es válido', async () => {
    // impEpeId está confirmada (test anterior): 3 gastos vivos en el edificio.
    const antes = await prisma.gasto.count({ where: { edificioId, deletedAt: null } });

    const deshecho = await apiFetch(baseUrl, `/api/ingesta/${impEpeId}/deshacer`, {
      method: 'POST',
      token: admin.accessToken,
    });
    assert.equal(deshecho.status, 200, JSON.stringify(deshecho.data));
    assert.equal(deshecho.data.importacion.estado, 'borrador');

    const imp = await prisma.importacion.findUnique({ where: { id: impEpeId } });
    assert.equal(imp.estado, 'borrador');
    assert.equal(imp.confirmadoPor, null);
    const despues = await prisma.gasto.count({ where: { edificioId, deletedAt: null } });
    assert.equal(despues, antes - 1);

    // El deshacer deja AuditLog (§5).
    const audit = await prisma.auditLog.findFirst({
      where: { tabla: 'importacion', registroId: impEpeId },
      orderBy: { createdAt: 'desc' },
    });
    assert.equal(audit.datosNuevos.estado, 'borrador');

    // Re-confirmar: antes moría en 409 IMPORTACION_YA_CONFIRMADA.
    const reconfirm = await apiFetch(baseUrl, `/api/ingesta/${impEpeId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        campos: {
          proveedorId: proveedorEpeId,
          monto: '130306.21',
          fechaGasto: '2025-08-29',
          periodo: '2025-08',
          rubroId,
        },
      },
    });
    assert.equal(reconfirm.status, 201, JSON.stringify(reconfirm.data));

    // Doble deshacer del re-confirm: el primero revierte, el segundo es 409.
    const otraVez = await apiFetch(baseUrl, `/api/ingesta/${impEpeId}/deshacer`, {
      method: 'POST',
      token: admin.accessToken,
    });
    assert.equal(otraVez.status, 200);
    const tercera = await apiFetch(baseUrl, `/api/ingesta/${impEpeId}/deshacer`, {
      method: 'POST',
      token: admin.accessToken,
    });
    assert.equal(tercera.status, 409);
    assert.equal(tercera.data.error.code, 'IMPORTACION_NO_CONFIRMADA');
  });
});
