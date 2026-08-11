// frontend/e2e/ingesta-atajos.spec.js — Atajos de teclado de la Mesa de
// Ingesta (EPIC-02 §2.3, B10):
//   ← / →   anterior / siguiente documento de la cola
//   Enter   acepta el valor detectado (el gate pendiente de ②)
//   ⌘↵      avanza de paso, respetando los gates
// Requiere el stack levantado con el seed y las fixtures del corpus.

import { expect, test } from '@playwright/test';
import path from 'node:path';

const FIXTURE_EPE = path.resolve('../backend/tests/fixtures/ingesta/epe.pdf');
const FIXTURE_GAS = path.resolve('../backend/tests/fixtures/ingesta/gas.pdf');

test('atajos: flechas entre documentos, Enter acepta el gate, ⌘↵ avanza', async ({ page }) => {
  await test.step('login, mesa y dos documentos en la cola', async () => {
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

    await page.locator('input[type="file"]').setInputFiles([FIXTURE_EPE, FIXTURE_GAS]);
    await expect(page.getByText('procesando…')).toHaveCount(0, { timeout: 15000 });
    while ((await page.getByRole('button', { name: 'Cargarlo igual' }).count()) > 0) {
      await page.getByRole('button', { name: 'Cargarlo igual' }).first().click();
      await expect(page.getByText('procesando…')).toHaveCount(0, { timeout: 15000 });
    }
    await expect(page.getByRole('button', { name: 'Revisar este documento →' })).toHaveCount(2, {
      timeout: 15000,
    });
  });

  await test.step('← → navega la cola sin tocar el mouse', async () => {
    await page.getByRole('button', { name: 'Revisar este documento →' }).first().click();
    const nav = page.getByRole('button', { name: 'Cola de documentos' });
    await expect(nav).toContainText('1 de 2');
    await expect(page.getByText('página 1 de 1')).toBeVisible(); // epe.pdf

    await page.keyboard.press('ArrowRight');
    await expect(nav).toContainText('2 de 2');
    await expect(page.getByText('página 1 de 2')).toBeVisible(); // gas.pdf

    await page.keyboard.press('ArrowLeft');
    await expect(nav).toContainText('1 de 2');
  });

  await test.step('Enter acepta el gate (plan de EPE) y ⌘↵ avanza a Depurar', async () => {
    await page.keyboard.press('Enter');
    // Al confirmarse, el área se colapsa sola al resumen verde.
    await expect(page.getByText('2 cuotas · cierra ✓')).toBeVisible();

    await page.keyboard.press('Meta+Enter');
    await expect(page.getByText('REGISTRO: GASTO')).toBeVisible();
  });
});
