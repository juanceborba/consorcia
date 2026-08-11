// frontend/e2e/ingesta-cola.spec.js — Cola paralela de la Mesa de Ingesta
// (EPIC-02 §2.1/§2.3, B7): varios archivos se suben juntos, la cola vive en
// el wizard (sobrevive a los pasos ②-⑤) y el "N de M ⌄" del header cambia
// de documento sin volver a la lista.
// Requiere el stack levantado con el seed y las fixtures del corpus
// (backend/tests/fixtures/ingesta, gitignoradas).

import { expect, test } from '@playwright/test';
import path from 'node:path';

const FIXTURE_EPE = path.resolve('../backend/tests/fixtures/ingesta/epe.pdf');
const FIXTURE_GAS = path.resolve('../backend/tests/fixtures/ingesta/gas.pdf');

test('cola paralela: dos archivos, N de M en el header, cola que sobrevive al wizard', async ({
  page,
}) => {
  await test.step('login y entrada a la mesa con edificio elegido', async () => {
    await page.goto('/login');
    await page.locator('#email').fill('admin@demo.com');
    await page.locator('#password').fill('demo1234');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page).not.toHaveURL(/\/login$/);

    await page.goto('/edificios');
    await page
      .getByRole('main')
      .locator('a[href^="/edificios/"]:not([href="/edificios/nuevo"])')
      .first()
      .click();
    await page.getByRole('link', { name: 'Gastos' }).click();
    await page.getByRole('button', { name: 'Subir comprobante' }).click();
    await expect(page).toHaveURL(/\/ingesta$/);
  });

  await test.step('dos archivos a la cola, cada uno procesado en paralelo', async () => {
    await page.locator('input[type="file"]').setInputFiles([FIXTURE_EPE, FIXTURE_GAS]);
    // Esperar a que ambas tarjetas lleguen a un estado terminal…
    await expect(page.getByText('procesando…')).toHaveCount(0, { timeout: 15000 });
    // …y forzar los duplicados de corridas anteriores, de a uno (cada
    // "cargarlo igual" vuelve a procesar la tarjeta).
    while ((await page.getByRole('button', { name: 'Cargarlo igual' }).count()) > 0) {
      await page.getByRole('button', { name: 'Cargarlo igual' }).first().click();
      await expect(page.getByText('procesando…')).toHaveCount(0, { timeout: 15000 });
    }
    await expect(page.getByRole('button', { name: 'Revisar este documento →' })).toHaveCount(2, {
      timeout: 15000,
    });
    await expect(page.getByText('Cola de ingesta · 2 documentos')).toBeVisible();
  });

  await test.step('abrir el primero: el header muestra "1 de 2" y la cola navega', async () => {
    await page.getByRole('button', { name: 'Revisar este documento →' }).first().click();
    await expect(page.getByText('página 1 de 1')).toBeVisible(); // epe.pdf, una página
    const nav = page.getByRole('button', { name: 'Cola de documentos' });
    await expect(nav).toContainText('1 de 2');

    // Cambiar al segundo desde el dropdown, sin volver al paso ①.
    await nav.click();
    await page.getByRole('button', { name: /gas/i }).click();
    await expect(page.getByText('página 1 de 2')).toBeVisible(); // gas.pdf, dos páginas
    await expect(nav).toContainText('2 de 2');
  });

  await test.step('volver al paso ①: la cola sigue ahí, con los dos estados', async () => {
    await page.getByRole('button', { name: '← Volver' }).click();
    await expect(page.getByText('Cola de ingesta · 2 documentos')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revisar este documento →' })).toHaveCount(2);
  });
});
