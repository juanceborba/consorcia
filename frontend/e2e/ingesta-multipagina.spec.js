// frontend/e2e/ingesta-multipagina.spec.js — Visor multi-página de la Mesa
// de Ingesta (EPIC-02 S5-B, B2). La fixture `gas.pdf` (Litoral Gas, corpus
// real de PRD-05-08 §6) tiene 2 páginas y coordenadas degradadas declaradas:
// el banner de degradación va en la página 1 y NO en la 2.
// Requiere el stack levantado con el seed (make up && make db-seed) y las
// fixtures del corpus en backend/tests/fixtures/ingesta (gitignoradas).

import { expect, test } from '@playwright/test';
import path from 'node:path';

const FIXTURE_GAS = path.resolve('../backend/tests/fixtures/ingesta/gas.pdf');

test('visor multi-página: navegar las páginas del documento en Revisar', async ({ page }) => {
  await test.step('login y entrada a la mesa con edificio elegido', async () => {
    await page.goto('/login');
    await page.locator('#email').fill('admin@demo.com');
    await page.locator('#password').fill('demo1234');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    // Entrando por /login directo, el post-login cae en /edificios.
    await expect(page).not.toHaveURL(/\/login$/);

    // El botón "Subir comprobante" del tab Gastos fija el edificio y abre la mesa.
    await page.goto('/edificios');
    await page.getByRole('main').locator('a[href^="/edificios/"]:not([href="/edificios/nuevo"])').first().click();
    await page.getByRole('link', { name: 'Gastos' }).click();
    await page.getByRole('button', { name: 'Subir comprobante' }).click();
    await expect(page).toHaveURL(/\/ingesta$/);
  });

  await test.step('upload de gas.pdf (2 páginas) y apertura en Revisar', async () => {
    await page.locator('input[type="file"]').setInputFiles(FIXTURE_GAS);
    const botonRevisar = page.getByRole('button', { name: 'Revisar este documento →' });
    const duplicado = page.getByRole('button', { name: 'Cargarlo igual' });
    // La tarjeta termina en 'listo' o en 'duplicado' (si el archivo ya se
    // cargó en este edificio): esperar el estado terminal antes de decidir.
    await expect(botonRevisar.or(duplicado)).toBeVisible();
    if (await duplicado.isVisible()) {
      await duplicado.click();
      await expect(botonRevisar).toBeVisible();
    }
    await botonRevisar.click();
    await expect(page.getByText('página 1 de 2')).toBeVisible();
  });

  await test.step('página 1: banner de degradación y navegación', async () => {
    await expect(page.getByText(/no permite el resaltado exacto/)).toBeVisible();
    await page.getByRole('button', { name: 'Página siguiente' }).click();
    await expect(page.getByText('página 2 de 2')).toBeVisible();
    // La degradación se mide sobre la página 1: el banner no la sigue.
    await expect(page.getByText(/no permite el resaltado exacto/)).not.toBeVisible();
    await page.getByRole('button', { name: 'Página anterior' }).click();
    await expect(page.getByText('página 1 de 2')).toBeVisible();
    await expect(page.getByText(/no permite el resaltado exacto/)).toBeVisible();
  });
});
