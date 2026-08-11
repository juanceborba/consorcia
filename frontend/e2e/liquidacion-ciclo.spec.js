// frontend/e2e/liquidacion-ciclo.spec.js — E2E del ciclo completo del sprint
// (S3-11, PRD-04-02 §1.1 + PRD-04-03 §2 y §5) en browser real.
//
// QUÉ CUBRE QUE NINGÚN OTRO SPEC CUBRE: el recorrido CONTINUO, en un solo hilo y
// sin atajos por API. Los specs de S3-08/09/10 cortan cada uno su tramo y crean
// sus datos de partida con `request.post` — que está bien para probar UNA
// pantalla, pero deja sin verificar lo único que le importa al administrador:
// que empezando con el edificio como está y cargando los gastos POR FORMULARIO
// se llega a un PDF descargable, y que el número que tipeó en el campo `monto`
// es el que termina impreso en el recibo. `gastos-carga.spec.js:16-17` lo declara
// explícitamente como el spec de cierre del sprint.
//
// El recorrido: 3 gastos por formulario (una ordinaria A, una ordinaria B de
// ascensor que se renormaliza entre las UF alcanzadas, y una extraordinaria) →
// Generar liquidación → preview con los TRES subtotales y el desglose por UF →
// Aprobar → Generar recibos → descargar el PDF → Anular.
//
// El fondo de reserva (S3-21) se verifica en sus dos lugares: como tercer
// subtotal de la cabecera y como TERCERA SECCIÓN del desglose de la UF, que es
// lo que imprime el recibo. La regla del 5% es la del seed de Torre Palermo.
//
// Requiere el stack levantado con el seed (make up && make db-seed).
//
// ESTRATEGIA DE PERÍODO: el mes anterior. Tiene que ser >= -3 para que la regla
// del fondo del seed ya esté vigente, y no lo toca ningún otro spec del mismo
// edificio (0 lo usa fondo-reserva.spec + los gastos del seed, -6
// esquemas-reparto, -7 y -11 liquidacion-preview, -9 liquidacion-aprobacion).
//
// Cleanup: la liquidación se anula por UI (es el último paso del workflow) y los
// gastos y el proveedor se dan de baja por API. Los recibos emitidos NO se
// borran: son documentación del consorcio (Ley 941). El sufijo con timestamp
// mantiene las corridas independientes por si un cleanup no llega a ejecutarse.

import { expect, test } from '@playwright/test';

const API = 'http://localhost:3000';

const SUFIJO = Date.now();
const PROVEEDOR = `E2E Ciclo ${SUFIJO}`;
const ORDINARIA_A = `E2E Ciclo administración ${SUFIJO}`;
const ORDINARIA_B = `E2E Ciclo ascensor ${SUFIJO}`;
const EXTRAORDINARIA = `E2E Ciclo obra ${SUFIJO}`;

const mesesAtras = (n) => {
  const hoy = new Date();
  return new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - n, 1))
    .toISOString()
    .slice(0, 7);
};
const PERIODO = mesesAtras(1);

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];
const etiquetaPeriodo = (periodo) => {
  const [anio, mes] = periodo.split('-');
  return `${MESES[Number(mes) - 1]} ${anio}`;
};

// El seed declara `categoriaB: ['ascensor']` en las unidades de Torre Palermo
// que no son cochera: es el servicio que ofrece el desplegable de la categoría B.
const SERVICIO_DEL_SEED = 'Ascensor';

// Los tres montos están elegidos para que los totales sean verificables a ojo y
// el fondo dé redondo: 300.000 + 120.000 = 420.000 ordinarias · 200.000
// extraordinarias · 5% de 420.000 = 21.000 de fondo · 641.000 general.
const TOTAL_ORDINARIAS = '420.000,00';
const TOTAL_EXTRAORDINARIAS = '200.000,00';
const TOTAL_FONDO = '21.000,00';
const TOTAL_GENERAL = '641.000,00';

async function tokenDeLaSesion(page) {
  return page.evaluate(() => {
    const guardado = JSON.parse(localStorage.getItem('consorcia-auth'));
    return guardado?.state?.accessToken ?? null;
  });
}

// Deja el período libre: una corrida que no llegó al cleanup dejaría su
// liquidación viva (el POST del diálogo daría 409) y sus gastos sumando a los
// totales que este spec afirma al peso.
async function limpiarCorridaPrevia(request, headers, edificioId) {
  const previas = await request.get(
    `${API}/api/edificios/${edificioId}/liquidaciones?periodo=${PERIODO}`,
    { headers },
  );
  for (const vieja of (await previas.json()).data ?? []) {
    if (vieja.estado !== 'ANULADA') {
      await request.post(`${API}/api/liquidaciones/${vieja.id}/anular`, { headers });
    }
  }

  const viejos = await request.get(
    `${API}/api/edificios/${edificioId}/gastos?periodo=${PERIODO}&limit=100`,
    { headers },
  );
  for (const gasto of (await viejos.json()).data ?? []) {
    if (gasto.concepto.startsWith('E2E ')) {
      await request.delete(`${API}/api/gastos/${gasto.id}`, { headers });
    }
  }
}

// Carga un gasto por el FORMULARIO. `crearProveedor` usa el alta inline del
// combobox (la primera vez el proveedor no existe); después se elige de la lista.
async function cargarGastoPorFormulario(page, gasto) {
  await page.getByRole('button', { name: 'Nuevo gasto' }).click();
  await expect(page.getByRole('heading', { name: 'Nuevo gasto' })).toBeVisible();

  await page.locator('#gasto-proveedor').fill(PROVEEDOR);
  if (gasto.crearProveedor) {
    await page.getByRole('button', { name: `Crear "${PROVEEDOR}"` }).click();
    await expect(page.locator('#proveedor-razon-social')).toHaveValue(PROVEEDOR);
    await page.getByRole('button', { name: 'Crear proveedor' }).click();
    await expect(page.getByText('Proveedor creado')).toBeVisible();
  } else {
    // La búsqueda pega al backend con debounce: se espera la opción antes de
    // clickearla, o el re-render la desmonta a mitad de camino.
    await page.getByRole('option', { name: PROVEEDOR }).click();
  }
  await expect(page.locator('#gasto-proveedor')).toHaveValue(PROVEEDOR);

  await page.locator('#gasto-concepto').fill(gasto.concepto);
  // Tipeado en es-AR, como lo escribe un administrador argentino.
  await page.locator('#gasto-monto').fill(gasto.monto);

  // La cascada no fija el `rubroId` hasta llegar a una hoja.
  await page.locator('#gasto-rubro').selectOption({ label: 'Mantenimiento' });
  await page.locator('#gasto-rubro-subrubro').selectOption({ label: 'Plomería' });

  await page.locator('#gasto-categoria').selectOption(gasto.categoria);
  if (gasto.servicio) {
    await page.locator('#gasto-servicio').selectOption({ label: gasto.servicio });
  }
  if (gasto.extraordinario) {
    await page.getByRole('radio', { name: 'Extraordinario' }).check();
  }

  // El período no es el corriente: es el que este spec liquida. La fecha tiene
  // que caer dentro (y no ser futura).
  await page.locator('#gasto-fecha').fill(`${PERIODO}-05`);
  await page.locator('#gasto-periodo').selectOption(PERIODO);

  await page.getByRole('button', { name: 'Cargar gasto' }).click();
  // El toast "Gasto cargado" del gasto anterior puede seguir en pantalla, así
  // que la señal de éxito es el diálogo cerrado: si el alta falla (validación o
  // 4xx) el form se queda abierto con el error.
  await expect(page.getByRole('heading', { name: 'Nuevo gasto' })).toHaveCount(0);
}

test('ciclo completo: cargar los gastos por formulario, liquidar, aprobar, enviar y descargar el recibo', async ({
  page,
  request,
}) => {
  await page.goto('/login');
  await page.locator('#email').fill('admin@demo.com');
  await page.locator('#password').fill('demo1234');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/edificios$/);

  await page.getByRole('link', { name: /Torre Palermo/ }).first().click();
  await expect(page).toHaveURL(/\/edificios\/[0-9a-f-]+\/unidades$/);
  const edificioId = page.url().match(/\/edificios\/([0-9a-f-]+)\//)[1];

  const token = await tokenDeLaSesion(page);
  expect(token).toBeTruthy();
  const headers = { Authorization: `Bearer ${token}` };

  const creados = { proveedorId: null, gastos: [], liquidacionId: null };

  await test.step('precondición: el período arranca libre', async () => {
    await limpiarCorridaPrevia(request, headers, edificioId);
  });

  await test.step('los tres gastos del período se cargan por el formulario', async () => {
    await page.getByRole('tab', { name: 'Gastos' }).click();
    await expect(page).toHaveURL(/\/gastos$/);

    // Ordinaria de categoría A: la pagan todas las UF por coeficiente.
    await cargarGastoPorFormulario(page, {
      concepto: ORDINARIA_A,
      monto: '300.000,00',
      categoria: 'A',
      crearProveedor: true,
    });

    // Ordinaria de categoría B: solo las UF con ascensor, con el coeficiente
    // renormalizado entre ellas (las cocheras del seed no lo tienen).
    await cargarGastoPorFormulario(page, {
      concepto: ORDINARIA_B,
      monto: '120.000,00',
      categoria: 'B',
      servicio: SERVICIO_DEL_SEED,
    });

    // Extraordinaria: Ley 941 la muestra aparte de las ordinarias.
    await cargarGastoPorFormulario(page, {
      concepto: EXTRAORDINARIA,
      monto: '200.000,00',
      categoria: 'A',
      extraordinario: true,
    });

    // Los ids para el cleanup salen de la API, no del DOM.
    const lista = await request.get(
      `${API}/api/edificios/${edificioId}/gastos?periodo=${PERIODO}&limit=100`,
      { headers },
    );
    const cargados = (await lista.json()).data ?? [];
    expect(cargados).toHaveLength(3);
    creados.gastos = cargados.map((g) => g.id);
    creados.proveedorId = cargados[0].proveedor.id;
  });

  await test.step('generar la liquidación del período lleva a su preview', async () => {
    await page.getByRole('tab', { name: 'Liquidaciones' }).click();
    await expect(page).toHaveURL(/\/liquidaciones$/);

    await page.getByRole('button', { name: 'Generar liquidación' }).click();
    await page.locator('#liquidacion-periodo').selectOption(PERIODO);
    await page.getByRole('button', { name: 'Generar liquidación' }).click();

    await expect(page.getByText('Liquidación generada')).toBeVisible();
    await expect(page).toHaveURL(/\/liquidaciones\/[0-9a-f-]+$/);
    creados.liquidacionId = page.url().split('/').pop();

    await expect(
      page.getByText(`Liquidación de ${etiquetaPeriodo(PERIODO)}`),
    ).toBeVisible();
    await expect(page.getByText('Borrador', { exact: true })).toBeVisible();
  });

  await test.step('la cabecera muestra los TRES subtotales y su total', async () => {
    // Lo que el administrador mira antes de aprobar: los montos que tipeó,
    // separados como manda la Ley 941, más el aporte al fondo (S3-21) como
    // subtotal propio — no escondido dentro de las ordinarias.
    await expect(page.getByText(TOTAL_ORDINARIAS).first()).toBeVisible();
    await expect(page.getByText(TOTAL_EXTRAORDINARIAS).first()).toBeVisible();
    await expect(page.getByText(TOTAL_FONDO).first()).toBeVisible();
    await expect(page.getByText(TOTAL_GENERAL).first()).toBeVisible();

    // El snapshot de la regla explica de dónde salió el número.
    await expect(
      page.getByText('5,00% de las expensas ordinarias', { exact: true }).first(),
    ).toBeVisible();

    await expect(
      page.getByText(/3 gasto\(s\) repartidos entre \d+ unidad\(es\)/),
    ).toBeVisible();
    // La preview denuncia sola si el pie no cierra contra el total general: que
    // la alerta NO esté es la afirmación del DoD.
    await expect(page.getByText('Los totales no reconcilian')).toHaveCount(0);
  });

  await test.step('el desglose de una UF trae las tres secciones, fondo incluido', async () => {
    // PB tiene ascensor en el seed, así que participa de los tres conceptos.
    const filaPB = page.locator('tbody tr').filter({ hasText: /^PB/ }).first();
    await filaPB.click();
    await expect(page.getByText(/Detalle de la unidad PB/)).toBeVisible();

    await expect(
      page.getByRole('heading', { name: 'Expensas ordinarias', level: 4 }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Expensas extraordinarias', level: 4 }),
    ).toBeVisible();
    // La tercera sección es la que S3-21 agregó y la que imprime el recibo.
    await expect(
      page.getByRole('heading', { name: 'Fondo de reserva', level: 4 }),
    ).toBeVisible();

    // Cada gasto tipeado aparece en el desglose con su concepto. Scopeado a la
    // tabla: el toast del último alta todavía puede estar en pantalla y también
    // nombra el concepto.
    const desglose = page.getByRole('table');
    await expect(desglose.getByText(ORDINARIA_A, { exact: true })).toBeVisible();
    await expect(desglose.getByText(ORDINARIA_B, { exact: true })).toBeVisible();
    await expect(desglose.getByText(EXTRAORDINARIA, { exact: true })).toBeVisible();
  });

  await test.step('aprobar congela el período', async () => {
    await page.getByRole('button', { name: 'Aprobar' }).click();
    await expect(page.getByText('¿Aprobar esta liquidación?')).toBeVisible();
    await page.getByRole('button', { name: 'Aprobar liquidación' }).click();

    await expect(page.getByText('Liquidación aprobada')).toBeVisible();
    await expect(page.getByText('Aprobada', { exact: true })).toBeVisible();
  });

  await test.step('y los gastos ya no se pueden editar desde el tab', async () => {
    // El otro extremo del congelamiento: la UI apaga la acción en vez de dejar
    // que el usuario choque con el 409 (`gastos-carga.spec.js` no podía llegar
    // hasta acá porque la UI de liquidación no existía cuando se escribió).
    await page.getByRole('tab', { name: 'Gastos' }).click();
    await expect(page).toHaveURL(/\/gastos$/);
    // La pantalla arranca en el período corriente y estos gastos son del
    // anterior: hay que mover el selector para verlos.
    await page.locator('#filtro-periodo').selectOption(PERIODO);
    await page.locator('#filtro-concepto').fill(ORDINARIA_A);

    await page.getByRole('button', { name: `Acciones de ${ORDINARIA_A}` }).click();
    await expect(page.getByRole('menuitem', { name: 'Editar' })).toBeDisabled();
    await expect(page.getByRole('menuitem', { name: 'Eliminar' })).toBeDisabled();
    await page.keyboard.press('Escape');
  });

  await test.step('enviar emite un recibo por UF', async () => {
    await page.goto(`/edificios/${edificioId}/liquidaciones/${creados.liquidacionId}`);
    await page.getByRole('button', { name: 'Generar recibos' }).click();
    await expect(page.getByText('¿Generar los recibos?')).toBeVisible();
    // El botón de confirmar comparte rótulo con el que abrió el diálogo.
    await page.getByRole('button', { name: 'Generar recibos' }).last().click();

    await expect(page.getByText('Recibos generados')).toBeVisible();
    await expect(page.getByText('Enviada', { exact: true })).toBeVisible();

    const descargas = page.getByRole('button', { name: /^Descargar el recibo/ });
    await expect(descargas.first()).toBeVisible();
    expect(await descargas.count()).toBeGreaterThan(1);
  });

  await test.step('el PDF de una UF se descarga', async () => {
    const [descarga] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /^Descargar el recibo/ }).first().click(),
    ]);
    expect(descarga.suggestedFilename()).toMatch(/^recibo-.+\.pdf$/);
    expect(await descarga.path()).toBeTruthy();
  });

  await test.step('anular cierra el ciclo y libera el período', async () => {
    await page.getByRole('button', { name: 'Anular' }).click();
    await expect(page.getByText('¿Anular esta liquidación?')).toBeVisible();
    await page.getByRole('button', { name: 'Anular liquidación' }).click();

    await expect(page.getByText('Liquidación anulada')).toBeVisible();
    await expect(page.getByText('Anulada', { exact: true })).toBeVisible();
  });

  await test.step('cleanup', async () => {
    // La liquidación ya quedó anulada por la UI; el POST es idempotente.
    if (creados.liquidacionId) {
      await request.post(`${API}/api/liquidaciones/${creados.liquidacionId}/anular`, {
        headers,
      });
    }
    for (const id of creados.gastos) {
      await request.delete(`${API}/api/gastos/${id}`, { headers });
    }
    if (creados.proveedorId) {
      await request.delete(`${API}/api/proveedores/${creados.proveedorId}`, { headers });
    }
  });
});
