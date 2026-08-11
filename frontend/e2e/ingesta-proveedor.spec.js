// frontend/e2e/ingesta-proveedor.spec.js — Alta en línea del proveedor con
// los datos extraídos del documento (EPIC-02 §3.6): razón social, CUIT,
// condición frente al IVA, email, teléfono y dirección.
//
// La fixture es afip.pdf (Benitez): su CUIT no existe en la org demo, así la
// acción es 'crear' (con INISOFT ya dado de alta sería 'ninguna' y no hay
// form). La precarga de la DIRECCIÓN completa (domicilio de dos líneas del
// layout AFIP estándar) queda cubierta por la suite de backend
// (tests/ingesta.test.js, caso INISOFT).
// Requiere el stack levantado con el seed y las fixtures del corpus.

import { expect, test } from '@playwright/test';
import path from 'node:path';

const FIXTURE_AFIP = path.resolve('../backend/tests/fixtures/ingesta/afip.pdf');

test('alta en línea: el Paso ④ precarga los datos del proveedor desde el documento', async ({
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

  await test.step('upload del comprobante AFIP y gate de Revisar', async () => {
    await page.locator('input[type="file"]').setInputFiles(FIXTURE_AFIP);
    const botonRevisar = page.getByRole('button', { name: 'Revisar este documento →' });
    const duplicado = page.getByRole('button', { name: 'Cargarlo igual' });
    await expect(botonRevisar.or(duplicado)).toBeVisible();
    if (await duplicado.isVisible()) {
      await duplicado.click();
      await expect(botonRevisar).toBeVisible();
    }
    await botonRevisar.click();
    // Benitez: sin vencimiento de pago — el gate es promover el monto.
    await page.getByRole('button', { name: 'Usar como monto del gasto' }).click();
    await page.getByRole('button', { name: 'Depurar el registro →' }).click();
  });

  await test.step('el alta en línea trae los datos del documento', async () => {
    await expect(page.getByText('Proveedor nuevo — se crea al confirmar')).toBeVisible();
    await expect(page.getByPlaceholder('Razón social')).toHaveValue('Augusto Javier Benitez');
    await expect(page.getByPlaceholder('CUIT')).toHaveValue('20-27539406-9');
    await expect(page.getByPlaceholder('Email')).toHaveValue('rominabenitezbelen@gmail.com');
    await expect(page.getByPlaceholder('Teléfono')).toHaveValue('3416-651974');
    // Condición IVA: el select va precargado con el código NORMALIZADO y el
    // texto crudo del documento queda a la vista para contrastar.
    await expect(
      page.getByLabel('Condición frente al IVA del proveedor nuevo'),
    ).toHaveValue('responsable_inscripto');
    await expect(page.getByText('El documento dice: "Responsable Inscripto"')).toBeVisible();
  });
});
