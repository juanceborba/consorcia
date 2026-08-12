// tests/ingesta-kb.test.js — KB de aprendizaje de la Mesa de Ingesta
// (EPIC-02 §10.3: "el entrenamiento es la confirmación").
//
// Cubre, sobre fixtures reales del corpus:
//   · el confirm aprende: fingerprint del layout (labels + posiciones, sin
//     valores) + anclas de los campos confirmados + identidad del emisor;
//   · el SEGUNDO documento de la misma tipología viene preconfigurado:
//     campos extraídos por replay de anclas (estrategia 'kb');
//   · la KB es POR ORGANIZACIÓN: la org B no ve lo aprendido por la org A;
//   · re-confirmar suma confirmaciones y fusiona anclas (no duplica filas);
//   · tipología nueva SIN posiciones (claro.pdf, fallback plain-text): se
//     aprende identidad solo por CUIT y el segundo documento ya se reconoce;
//   · no hay cross-match: la KB de un emisor no reconoce el PDF de otro.
//
// Mismas fixtures gitignoradas que ingesta.test.js: si faltan, se saltea.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { levantarApp, cerrarApp, cerrarConexiones, apiFetch, login, prisma } from './helpers.js';
import { raizStorage } from '../src/services/almacenamiento.js';
import { procesarDocumento } from '../src/services/docproc/index.js';
import { construirEntradaKb, coincidirKb } from '../src/services/docproc/kb.js';

const SUFIJO = randomUUID().slice(0, 8);
const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures', 'ingesta');
const CUIT_INISOFT = '30-71786628-9';
const CUIT_CLARO = '30-66328849-7';

async function existeFixtures() {
  try {
    await fs.access(path.join(FIXTURES, 'afip-generico.pdf'));
    await fs.access(path.join(FIXTURES, 'claro.pdf'));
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

// Sin fixtures (CI) la suite se saltea ENTERA: cerrar las conexiones que
// los imports ya abrieron o el proceso queda colgado (ver helpers.js).
const HAY_FIXTURES = await existeFixtures();
if (!HAY_FIXTURES) await cerrarConexiones();

describe('ingesta (§10.3): KB de aprendizaje', { skip: !HAY_FIXTURES }, () => {
  let server;
  let baseUrl;
  let admin;
  let adminSur; // org B
  let edificioId;
  let edificioBId;
  let rubroId;
  let rubroBId;
  let orgA;
  let orgB;
  let impInisoft2Id;
  let impClaroId;

  before(async () => {
    ({ server, baseUrl } = await levantarApp());
    ({ data: admin } = await login(baseUrl, 'admin@demo.com', 'demo1234'));
    ({ data: adminSur } = await login(baseUrl, 'admin.sur@demo.com', 'demo1234'));
    orgA = admin.user.organizacionId;
    orgB = adminSur.user.organizacionId;

    // Limpieza PREVIA de la KB: una corrida anterior pudo morir a mitad de
    // camino y las entradas aprendidas cambian lo que devuelve el upload.
    // Acotada a los CUITs de ESTA suite: la KB del resto de la org es dato
    // real de la mesa, no residuo de test.
    await prisma.emisorAprendido.deleteMany({
      where: { organizacionId: { in: [orgA, orgB] }, cuit: { in: [CUIT_INISOFT, CUIT_CLARO] } },
    });
    // Idem con el proveedor Claro de pruebas (sus gastos son siempre residuo
    // de test). INISOFT NO se toca: puede ser el proveedor real del e2e de la
    // mesa, con gastos ajenos a esta suite.
    await prisma.gasto.deleteMany({ where: { proveedor: { cuit: CUIT_CLARO } } });
    await prisma.proveedor.deleteMany({ where: { cuit: CUIT_CLARO } }).catch(() => {});

    const { data: edificio } = await apiFetch(baseUrl, '/api/edificios', {
      method: 'POST',
      token: admin.accessToken,
      body: {
        nombre: `Edificio KB ${SUFIJO}`,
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
      body: { nombre: `Servicios KB ${SUFIJO}` },
    });
    rubroId = rubro.id;

    const { data: edificioB } = await apiFetch(baseUrl, '/api/edificios', {
      method: 'POST',
      token: adminSur.accessToken,
      body: {
        nombre: `Edificio KB B ${SUFIJO}`,
        direccion: 'Calle de Prueba 456',
        codigoPostal: 'C1414ABC',
        totalM2: 300,
        fechaInicioAdmin: '2026-07-01',
      },
    });
    edificioBId = edificioB.id;
    const { data: rubroB } = await apiFetch(baseUrl, '/api/rubros', {
      method: 'POST',
      token: adminSur.accessToken,
      body: { nombre: `Servicios KB B ${SUFIJO}` },
    });
    rubroBId = rubroB.id;
  });

  after(async () => {
    const impIds = [impInisoft2Id, impClaroId].filter(Boolean);
    await prisma.auditLog.deleteMany({ where: { tabla: 'importacion', registroId: { in: impIds } } });
    await prisma.emisorAprendido.deleteMany({
      where: { organizacionId: { in: [orgA, orgB] }, cuit: { in: [CUIT_INISOFT, CUIT_CLARO] } },
    });
    await prisma.gasto.deleteMany({ where: { edificioId: { in: [edificioId, edificioBId] } } });
    await prisma.documento.deleteMany({ where: { edificioId: { in: [edificioId, edificioBId] } } });
    await prisma.importacion.deleteMany({ where: { edificioId: { in: [edificioId, edificioBId] } } });
    // Los proveedores creados por el confirm pueden quedar referenciados por
    // gastos ajenos a la suite (e2e de la mesa): un deleteMany por CUIT, con
    // catch propio — si uno falla por FK no arrastra al otro.
    for (const cuit of [CUIT_INISOFT, CUIT_CLARO]) {
      await prisma.proveedor.deleteMany({ where: { cuit } }).catch(() => {});
    }
    await prisma.rubro.deleteMany({ where: { id: { in: [rubroId, rubroBId] } } }).catch(() => {});
    if (edificioId) await prisma.edificio.delete({ where: { id: edificioId } }).catch(() => {});
    if (edificioBId) await prisma.edificio.delete({ where: { id: edificioBId } }).catch(() => {});
    await fs.rm(path.join(raizStorage(), 'ingesta'), { recursive: true, force: true });
    await cerrarApp(server);
  });

  it('el confirm aprende: fingerprint del layout + anclas + identidad (sin valores)', async () => {
    const subida = await subir(baseUrl, edificioId, 'afip-generico.pdf', {
      token: admin.accessToken,
    });
    assert.equal(subida.status, 201);
    const { sobre } = subida.data;
    // El fingerprint se computa en todo PDF con posiciones (semilla o no).
    assert.ok(sobre.tipologia.fingerprint.huella);
    assert.ok(sobre.tipologia.fingerprint.labels > 20);

    const imp = await prisma.importacion.findUnique({ where: { id: subida.data.importacionId } });
    assert.equal(imp.layoutFingerprint.huella, sobre.tipologia.fingerprint.huella);

    const { status, data } = await apiFetch(
      baseUrl,
      `/api/ingesta/${subida.data.importacionId}/confirmar`,
      {
        method: 'POST',
        token: admin.accessToken,
        body: {
          campos: {
            monto: '4593540.23',
            fechaGasto: '2023-05-18',
            periodo: '2023-05',
            rubroId,
          },
          proveedorNuevo: { razonSocial: 'INISOFT S. R. L.', cuit: CUIT_INISOFT },
        },
      }
    );
    assert.equal(status, 201, JSON.stringify(data));

    const kb = await prisma.emisorAprendido.findFirst({
      where: { organizacionId: orgA, cuit: CUIT_INISOFT },
    });
    assert.ok(kb, 'el confirm no dejó entrada en la KB');
    assert.equal(kb.huella, sobre.tipologia.fingerprint.huella);
    assert.equal(kb.nombre, 'INISOFT S. R. L.');
    assert.equal(kb.destino, 'comprobante-afip');
    assert.equal(kb.confirmaciones, 1);
    assert.ok(kb.fingerprint.length > 20);

    // Anclas: los campos semánticos confirmados (monto, fechaGasto) con su
    // coordenada; los de máquina validados. NUNCA valores: ninguna ancla
    // guarda "4593540,23" ni "18/05/2023".
    const camposAncla = kb.anclas.map((a) => a.campo);
    assert.ok(camposAncla.includes('monto'), 'falta la ancla del monto');
    assert.ok(camposAncla.includes('fechaGasto'), 'falta la ancla de fechaGasto');
    const anclaMonto = kb.anclas.find((a) => a.campo === 'monto');
    assert.equal(anclaMonto.origen, 'confirmacion');
    assert.equal(typeof anclaMonto.x, 'number');
    assert.equal(typeof anclaMonto.y, 'number');
    const serializado = JSON.stringify(kb.anclas);
    assert.ok(!serializado.includes('4593540'), 'la KB guardó un valor (monto)');
    assert.ok(!JSON.stringify(kb.fingerprint).includes('4593540'), 'el fingerprint guardó un valor');
  });

  it('el segundo documento viene preconfigurado por las anclas aprendidas', async () => {
    const segunda = await subir(baseUrl, edificioId, 'afip-generico.pdf', {
      token: admin.accessToken,
      forzar: true,
    });
    assert.equal(segunda.status, 201);
    impInisoft2Id = segunda.data.importacionId;
    const { sobre } = segunda.data;

    // La identidad la da la semilla (inisoft); lo aprendido suma campos que
    // los finders no producen — el fechaGasto confirmado en el doc anterior.
    assert.equal(sobre.tipologia.emisor.id, 'inisoft');
    const fechaGasto = sobre.campos.find((c) => c.nombre === 'fechaGasto');
    assert.ok(fechaGasto, 'falta el campo fechaGasto aprendido');
    assert.equal(fechaGasto.valor, '18/05/2023');
    assert.equal(fechaGasto.estrategia, 'kb');
    assert.equal(fechaGasto.confianza, 'media'); // replay: el humano revisa
    assert.ok(fechaGasto.provenance?.idx != null, 'el campo aprendido no tiene provenance');
  });

  it('la KB es por organización: la org B no ve lo aprendido por la org A', async () => {
    const subida = await subir(baseUrl, edificioBId, 'afip-generico.pdf', {
      token: adminSur.accessToken,
    });
    assert.equal(subida.status, 201);
    const aprendidos = subida.data.sobre.campos.filter((c) => c.estrategia === 'kb' && c.nombre !== 'cuitEmisor');
    assert.equal(aprendidos.length, 0, 'la org B recibió campos de la KB de la org A');
    const kbB = await prisma.emisorAprendido.count({ where: { organizacionId: orgB } });
    assert.equal(kbB, 0);
  });

  it('re-confirmar suma confirmaciones y fusiona anclas (no duplica la fila)', async () => {
    const proveedor = await prisma.proveedor.findFirst({
      where: { cuit: CUIT_INISOFT, organizacionId: orgA },
    });
    const { status, data } = await apiFetch(
      baseUrl,
      `/api/ingesta/${impInisoft2Id}/confirmar`,
      {
        method: 'POST',
        token: admin.accessToken,
        body: {
          campos: {
            proveedorId: proveedor.id,
            monto: '4593540.23',
            fechaGasto: '2023-05-18',
            periodo: '2023-05',
            rubroId,
          },
        },
      }
    );
    assert.equal(status, 201, JSON.stringify(data));

    const filas = await prisma.emisorAprendido.findMany({
      where: { organizacionId: orgA, cuit: CUIT_INISOFT },
    });
    assert.equal(filas.length, 1);
    assert.equal(filas[0].confirmaciones, 2);
  });

  it('tipología nueva sin posiciones (claro): aprende por CUIT y el segundo ya se reconoce', async () => {
    // claro.pdf rompe processPdf Y extractTextWithPositions (PRD-05-08 §6.5):
    // no hay fingerprint posible — la identidad se aprende solo por CUIT.
    const primera = await subir(baseUrl, edificioId, 'claro.pdf', {
      token: admin.accessToken,
    });
    assert.equal(primera.status, 201);
    impClaroId = primera.data.importacionId;
    assert.equal(primera.data.sobre.tipologia.esNueva, true);
    assert.equal(primera.data.sobre.tipologia.fingerprint, null);

    const { status, data } = await apiFetch(baseUrl, `/api/ingesta/${impClaroId}/confirmar`, {
      method: 'POST',
      token: admin.accessToken,
      body: {
        campos: {
          monto: '12345.67',
          fechaGasto: '2026-07-20',
          periodo: '2026-07',
          rubroId,
        },
        proveedorNuevo: { razonSocial: `Claro KB ${SUFIJO}`, cuit: CUIT_CLARO },
      },
    });
    assert.equal(status, 201, JSON.stringify(data));

    const kb = await prisma.emisorAprendido.findFirst({
      where: { organizacionId: orgA, cuit: CUIT_CLARO },
    });
    assert.ok(kb, 'el confirm de claro no dejó entrada en la KB');
    assert.equal(kb.huella, null); // sin posiciones no hay fingerprint

    // El segundo documento del mismo emisor: reconocido por CUIT en el
    // texto, sin KB semilla ni posiciones (§10.2 camino 1 con lo aprendido).
    const segunda = await subir(baseUrl, edificioId, 'claro.pdf', {
      token: admin.accessToken,
      forzar: true,
    });
    assert.equal(segunda.status, 201);
    const { tipologia } = segunda.data.sobre;
    assert.equal(tipologia.esNueva, false);
    assert.equal(tipologia.emisor.aprendido, true);
    assert.equal(tipologia.emisor.via, 'cuit');
    // El nombre es el del proveedor efectivamente usado en el confirm (si el
    // CUIT ya existía por una corrida anterior, el dedup lo reutiliza).
    assert.equal(tipologia.emisor.nombre, data.proveedor.razonSocial);
    assert.equal(tipologia.emisor.cuit, CUIT_CLARO);
    assert.equal(tipologia.confianzaTipologia, 'alta');
  });

  it('no hay cross-match: la KB de un emisor no reconoce el PDF de otro', async () => {
    // Nivel docproc (puro): la entrada aprendida de INISOFT contra las
    // posiciones y el texto de EPE — ni CUIT ni fingerprint deben coincidir.
    const afip = await fs.readFile(path.join(FIXTURES, 'afip-generico.pdf'));
    const epe = await fs.readFile(path.join(FIXTURES, 'epe.pdf'));
    const sobreInisoft = await procesarDocumento(afip);
    const entrada = construirEntradaKb({
      sobre: sobreInisoft,
      camposEditados: {},
      campos: { monto: '4593540.23', fechaGasto: '2023-05-18' },
      proveedor: { cuit: CUIT_INISOFT, razonSocial: 'INISOFT S. R. L.' },
      destino: 'comprobante-afip',
    });
    const sobreEpe = await procesarDocumento(epe);
    const match = coincidirKb(
      {
        texto: sobreEpe.crudo.markdown,
        items: sobreEpe.crudo.positions.filter((p) => p.pagina === 1),
      },
      [entrada]
    );
    assert.equal(match, null);
  });
});
