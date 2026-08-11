// frontend/e2e/sesion-refresh.spec.js — Regresión del bug "la sesión se
// pierde": el access token dura 15m y el backend ROTA el refresh token en
// cada /refresh. Una pantalla con N queries paralelas y el access vencido
// cosechaba N refreshes en paralelo: el primero rotaba, los demás limpiaban
// la sesión entera (user null → desaparecen los botones con permiso).
// El fix es single-flight en auth.store.refresh().
//
// El escenario se reproduce exacto: login real → accessToken podrido en
// localStorage (el refreshToken queda válido) → página con queries paralelas.
// Requiere el stack levantado con el seed.

import { expect, test } from '@playwright/test';

test('access token vencido + queries paralelas: la sesión sobrevive (refresh single-flight)', async ({
  page,
}) => {
  await test.step('login real', async () => {
    await page.goto('/login');
    await page.locator('#email').fill('admin@demo.com');
    await page.locator('#password').fill('demo1234');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page).not.toHaveURL(/\/login$/);
  });

  await test.step('access token podrido (como si hubieran pasado 15 min)', async () => {
    await page.evaluate(() => {
      const crudo = localStorage.getItem('consorcia-auth');
      const sesion = JSON.parse(crudo);
      sesion.state.accessToken = 'access-token-vencido';
      localStorage.setItem('consorcia-auth', JSON.stringify(sesion));
    });
  });

  await test.step('página con queries paralelas: refresh único y sesión viva', async () => {
    // El tab Gastos dispara varias queries a la vez (gastos, edificios,
    // rubros, organización): antes del fix, sus 401 concurrentes limpiaban
    // la sesión.
    await page.goto('/edificios');
    await page
      .getByRole('main')
      .locator('a[href^="/edificios/"]:not([href="/edificios/nuevo"])')
      .first()
      .click();
    await page.getByRole('link', { name: 'Gastos' }).click();

    // La sesión NO se pierde: no cae en /login y el botón con permiso
    // (org_admin) está — es el que desaparecía con el bug.
    await expect(page).not.toHaveURL(/\/login$/);
    await expect(page.getByRole('button', { name: 'Nuevo gasto' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Subir comprobante' })).toBeVisible();

    // Y las queries reintentadas con el token rotado traen datos.
    await expect(page.getByRole('table')).toBeVisible();
  });
});
