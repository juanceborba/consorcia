// tests/ingesta.test.js — Slice S5-A: upload + procesamiento de la Mesa de
// Ingesta (EPIC-02 §2/§4/§5 · PRD-05-08 §5/§8 · policies cerbos/importacion.yaml).
//
// Cubre, sobre fixtures REALES del corpus argentino (PRD-05-08 §6):
//   · EPE: extracción completa con plan de cuotas y verificación aritmética;
//   · Gas: valores correctos con degradación de coordenadas declarada;
//   · AFIP: label-valor del proveedor + monto;
//   · Claro: processPdf rompe y el escalón plain-text salva el documento;
//   · JPEG: unsupported_format honesto (necesita OCR, capa 2 no disponible);
//   · gate de duplicados por hash antes de procesar (+ forzar);
//   · GET /api/ingesta/:id con el sobre persistido;
//   · autorización: gestor sube pero la org B no ve nada (aislamiento).
//
// Las fixtures son reales y NO se commitean (tests/fixtures/ingesta/.gitignore):
// si faltan, la suite se saltea entera para no romper CI.
//
// Los períodos/edificios son propios de esta suite y se limpian en after().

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
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    }
  );
  return { status: res.status, data: await res.json().catch(() => null) };
}

// Sin fixtures (CI) la suite se saltea ENTERA: el `after()` no corre y las
// conexiones que los imports ya abrieron (Redis conecta eager) retendrían el
// proceso para siempre — hay que cerrarlas acá (CI, 2026-08-11).
const HAY_FIXTURES = await existeFixtures();
if (!HAY_FIXTURES) await cerrarConexiones();

describe('ingesta (S5-A): upload + procesamiento', { skip: !HAY_FIXTURES }, () => {
  let server;
  let baseUrl;
  let admin;
  let gestor;
  let adminSur; // org B
  let edificioId;
  let edificioBId;
  let importacionEpeId;

  before(async () => {
    ({ server, baseUrl } = await levantarApp());
    ({ data: admin } = await login(baseUrl, 'admin@demo.com', 'demo1234'));
    ({ data: gestor } = await login(baseUrl, 'gestor@demo.com', 'demo1234'));
    ({ data: adminSur } = await login(baseUrl, 'admin.sur@demo.com', 'demo1234'));

    const { status, data: edificio } = await apiFetch(baseUrl, '/api/edificios', {
      method: 'POST',
      token: admin.accessToken,
      body: {
        nombre: `Edificio Ingesta ${SUFIJO}`,
        direccion: 'Calle de Prueba 123',
        codigoPostal: 'C1414ABC',
        totalM2: 300,
        fechaInicioAdmin: '2026-07-01',
      },
    });
    assert.equal(status, 201);
    edificioId = edificio.id;

    const { data: edificioB } = await apiFetch(baseUrl, '/api/edificios', {
      method: 'POST',
      token: adminSur.accessToken,
      body: {
        nombre: `Edificio Ingesta B ${SUFIJO}`,
        direccion: 'Calle de Prueba 456',
        codigoPostal: 'C1414ABC',
        totalM2: 300,
        fechaInicioAdmin: '2026-07-01',
      },
    });
    edificioBId = edificioB.id;
  });

  after(async () => {
    await prisma.importacion.deleteMany({ where: { edificioId: { in: [edificioId, edificioBId] } } });
    if (edificioId) await prisma.edificio.delete({ where: { id: edificioId } }).catch(() => {});
    if (edificioBId) await prisma.edificio.delete({ where: { id: edificioBId } }).catch(() => {});
    await fs.rm(path.join(raizStorage(), 'ingesta'), { recursive: true, force: true });
    await cerrarApp(server);
  });

  it('EPE: extracción completa, plan de cuotas que cierra contra el total', async () => {
    const { status, data } = await subir(baseUrl, edificioId, 'epe.pdf', {
      token: admin.accessToken,
    });
    assert.equal(status, 201);
    assert.ok(data.importacionId);
    importacionEpeId = data.importacionId;

    const { sobre } = data;
    assert.equal(sobre.status, 'complete');
    assert.equal(sobre.documento.motor, 'pdf-inspector');
    assert.equal(sobre.documento.capa, '1a');
    assert.equal(sobre.tipologia.emisor.id, 'epe');
    assert.equal(sobre.tipologia.esNueva, false);

    const plan = sobre.campos.find((c) => c.nombre === 'planVencimientos');
    assert.ok(plan, 'falta el plan de cuotas en campos');
    assert.equal(plan.valor.length, 2);
    assert.equal(plan.valor[0].fecha, '15/09/2025');
    assert.equal(plan.valor[0].fechaRecargo, '25/09/2025');

    const verif = sobre.estructura.verificaciones.find((v) => v.regla === 'plan=total');
    assert.ok(verif.cierra, `el plan no cierra: ${JSON.stringify(verif)}`);
    assert.equal(Math.round(verif.total), 130306);

    // Persistencia: la fila tiene hash, estado y el sobre entero en crudo.
    const fila = await prisma.importacion.findUnique({ where: { id: importacionEpeId } });
    assert.equal(fila.estado, 'borrador');
    assert.equal(fila.estadoExtraccion, 'complete');
    assert.equal(fila.subidoPor, admin.user.id);
    assert.ok(fila.crudo.crudo.positions.length > 100, 'el crudo no guardó las posiciones');
    assert.ok(fila.storageKey);
  });

  it('duplicado: el gate avisa antes de procesar; ?forzar=true registra igual', async () => {
    const dup = await subir(baseUrl, edificioId, 'epe.pdf', { token: admin.accessToken });
    assert.equal(dup.status, 200);
    assert.equal(dup.data.duplicado, true);
    assert.equal(dup.data.previa.id, importacionEpeId);

    const forzado = await subir(baseUrl, edificioId, 'epe.pdf', {
      token: admin.accessToken,
      forzar: true,
    });
    assert.equal(forzado.status, 201);
    assert.notEqual(forzado.data.importacionId, importacionEpeId);
  });

  it('gas: coordenadas degradadas reparadas con pdf.js, valores intactos', async () => {
    const { status, data } = await subir(baseUrl, edificioId, 'gas.pdf', {
      token: admin.accessToken,
    });
    assert.equal(status, 201);
    assert.equal(data.sobre.tipologia.emisor.id, 'litoral-gas');

    // PRD-05-08 §6.8 opción c: pdf-inspector devolvía el 51% de los ítems de
    // la página 1 fuera de página; el reparo con pdf.js (match por texto)
    // baja eso por debajo del umbral del 20% y levanta la degradación.
    const { reparacion, degradacion } = data.sobre.documento;
    assert.ok(reparacion, 'falta la evidencia del reparo');
    assert.equal(reparacion.motor, 'pdf.js');
    assert.ok(reparacion.pctFueraAntes > 20, `antes: ${reparacion.pctFueraAntes}%`);
    assert.ok(reparacion.pctFueraDespues <= 20, `después: ${reparacion.pctFueraDespues}%`);
    assert.equal(degradacion, null);

    // Los valores no se tocan: el reparo es de coordenadas, no de texto.
    const venc = data.sobre.campos.find((c) => c.nombre === 'vencimiento');
    const monto = data.sobre.campos.find((c) => c.nombre === 'monto');
    assert.equal(venc.valor, '10/08/2026');
    assert.ok(monto.valor.includes('4.976,37'));

    // Y la provenance ahora cae DENTRO de la página (595×841pt): el
    // resaltado exacto vuelve para este emisor.
    const porIdx = new Map(data.sobre.crudo.positions.map((p) => [p.idx, p]));
    for (const idx of monto.provenance.idxs) {
      const it = porIdx.get(idx);
      assert.ok(it.x >= 0 && it.x <= 600 && it.y >= 0 && it.y <= 850, `idx ${idx} fuera: ${it.x},${it.y}`);
    }
  });

  it('AFIP: label-valor extrae el proveedor y el finder el monto', async () => {
    const { status, data } = await subir(baseUrl, edificioId, 'afip.pdf', {
      token: admin.accessToken,
    });
    assert.equal(status, 201);
    assert.equal(data.sobre.tipologia.emisor.id, 'afip-benitez');
    const cuit = data.sobre.campos.find((c) => c.nombre === 'cuit');
    assert.equal(cuit.valor, '20-27539406-9');
    assert.equal(cuit.estrategia, 'label-valor');
    const monto = data.sobre.campos.find((c) => c.nombre === 'monto');
    assert.ok(monto.valor.includes('1766600'));
  });

  it('Claro: processPdf rompe y el escalón plain-text salva el documento', async () => {
    const { status, data } = await subir(baseUrl, edificioId, 'claro.pdf', {
      token: admin.accessToken,
    });
    assert.equal(status, 201);
    // PRD-05-08 §6.5: este archivo rompe processPdf con "invalid content
    // stream" pero extractText devuelve 5.910 caracteres. El fallback es
    // sobre la excepción, no sobre un flag.
    assert.equal(data.sobre.documento.rutaExtraccion, 'plain-text');
    assert.ok(data.sobre.crudo.text.length > 5000);
  });

  it('AFIP genérico (INISOFT, en la KB semilla): extracción completa por finders + label-valor', async () => {
    const { status, data } = await subir(baseUrl, edificioId, 'afip-generico.pdf', {
      token: admin.accessToken,
    });
    assert.equal(status, 201);
    const { sobre } = data;
    // INISOFT entró a la KB semilla (2026-08-05). Sin áreas por anclas todavía:
    // vencimiento y total salen de los finders agnósticos, el proveedor del
    // label-valor genérico AFIP.
    assert.equal(sobre.tipologia.emisor.id, 'inisoft');
    assert.equal(sobre.tipologia.esNueva, false);

    const campo = (n) => sobre.campos.find((c) => c.nombre === n);
    assert.equal(campo('cuitEmisor').valor, '30-71786628-9');
    assert.equal(campo('fechaEmision').valor, '18/05/2023');
    // El vencimiento es el de pago, no el del CAE (trampa excluida por label).
    assert.equal(campo('vencimiento').valor, '26/05/2023');
    // El monto es el Importe Total (formato plano ARCA, sin separador de miles).
    assert.equal(campo('monto').valor, '4593540,23');
    // Datos del proveedor para el alta en línea (label-valor genérico AFIP):
    // el domicilio es de DOS líneas y se concatena completo; la condición
    // frente al IVA no se traga el label siguiente de la fila.
    const prov = sobre.estructura.proveedorExtraido;
    assert.equal(prov.razonSocialEmisor.valor, 'INISOFT S. R. L.');
    assert.equal(prov.domicilio.valor, 'Catamarca 3527 Piso:1 Dpto:OF. - Rosario Norte, Santa Fe');
    assert.equal(prov.condicionIva.valor, 'IVA Responsable Inscripto');
    // Normalizada: el documento la escribe como quiere, el código es canónico.
    assert.equal(prov.condicionIva.valorNorm, 'responsable_inscripto');
  });

  it('JPEG: unsupported_format honesto (necesita OCR, capa 2 no disponible)', async () => {
    const { status, data } = await subir(baseUrl, edificioId, 'foto.jpeg', {
      token: admin.accessToken,
    });
    assert.equal(status, 201); // se registra: nada se rechaza en silencio (§8)
    assert.equal(data.sobre.status, 'unsupported_format');
    assert.equal(data.sobre.documento.formato, 'jpeg');
    assert.match(data.sobre.reviewReason, /OCR/);
    const fila = await prisma.importacion.findUnique({ where: { id: data.importacionId } });
    assert.equal(fila.estadoExtraccion, 'unsupported_format');
  });

  it('GET /api/ingesta/:id devuelve la importación con su sobre', async () => {
    const { status, data } = await apiFetch(baseUrl, `/api/ingesta/${importacionEpeId}`, {
      token: admin.accessToken,
    });
    assert.equal(status, 200);
    assert.equal(data.id, importacionEpeId);
    assert.equal(data.sobre.tipologia.emisor.id, 'epe');
    assert.ok(data.sobre.estructura.plan.length === 2);
  });

  it('autorización: el gestor sube en su edificio asignado; la org B no ve nada', async () => {
    // El gestor NO tiene asignado este edificio de prueba → 403 al subir.
    const sinAsignar = await subir(baseUrl, edificioId, 'afip.pdf', { token: gestor.accessToken });
    assert.equal(sinAsignar.status, 403);

    // Org B sube en SU edificio → ok; pero no ve la importación de org A.
    const deB = await subir(baseUrl, edificioBId, 'afip.pdf', { token: adminSur.accessToken });
    assert.equal(deB.status, 201);

    const espiando = await apiFetch(baseUrl, `/api/ingesta/${importacionEpeId}`, {
      token: adminSur.accessToken,
    });
    assert.equal(espiando.status, 404); // otra org: 404, no 403 (no confirmar que existe)

    const sinToken = await apiFetch(baseUrl, `/api/ingesta/${importacionEpeId}`, {});
    assert.equal(sinToken.status, 401);
  });

  it('sin archivo: 400 con mensaje en castellano', async () => {
    const res = await fetch(`${baseUrl}/api/edificios/${edificioId}/ingesta/documentos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.accessToken}`, 'Content-Type': 'multipart/form-data; boundary=x' },
      body: '--x--\r\n',
    });
    assert.equal(res.status, 400);
  });
});
