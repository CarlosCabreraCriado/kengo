import { test as setup, expect } from '@playwright/test';
import path from 'path';

const authFile = path.join(__dirname, '.auth/user.json');

setup('authenticate', async ({ page }, testInfo) => {
  const email = process.env.E2E_USER_EMAIL;
  const password = process.env.E2E_USER_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'E2E_USER_EMAIL y E2E_USER_PASSWORD deben estar definidos en .env.e2e',
    );
  }

  console.log('🔐 Iniciando autenticación...');
  console.log(`📧 Email: ${email}`);

  // Navegar a la página de login
  await page.goto('/login');
  await page.waitForLoadState('networkidle');

  // El input real vive dentro de <ui2-input> (el formControlName está en el
  // host, no en el <input>): se localiza por su <label for>. `exact` evita
  // casar con el botón «Mostrar contraseña» del campo de contraseña.
  const emailInput = page.getByLabel('Email', { exact: true });
  await emailInput.waitFor({ state: 'visible', timeout: 15000 });
  await emailInput.fill(email);

  const passwordInput = page.getByLabel('Contraseña', { exact: true });
  await passwordInput.fill(password);

  await page.getByRole('button', { name: 'Iniciar sesión' }).click();

  // Esperar a que redirija a /inicio
  await page.waitForURL(/\/inicio/, { timeout: 20000 });
  console.log('✅ Login exitoso');

  // Verificar que estamos autenticados
  await expect(page).toHaveURL(/.*inicio/);

  // Guardar el estado de autenticación
  await page.context().storageState({ path: authFile });
  console.log(`✅ Sesión guardada en: ${authFile}`);
});
