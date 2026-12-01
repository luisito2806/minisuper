// Pruebas de navegador (Playwright): abren la demostración (cuatro semanas
// de datos de ejemplo en PostgreSQL en memoria) y usan la aplicación como
// una persona: entrar, vender, caja, productos, configuración, impresora…
//
//   npm install --no-save @playwright/test@1   (una vez)
//   npx playwright install chromium             (una vez)
//   npm run e2e
import { defineConfig } from '@playwright/test';

const PUERTO = 3100;

export default defineConfig({
  testDir: 'e2e',
  // Todas comparten la misma demo: una por una, en orden (01-, 02-, …).
  workers: 1,
  fullyParallel: false,
  timeout: 90 * 1000,
  expect: { timeout: 10 * 1000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${PUERTO}`,
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
    viewport: { width: 1366, height: 820 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/demo.js',
    url: `http://127.0.0.1:${PUERTO}/login.html`,
    env: { PORT: String(PUERTO) },
    timeout: 3 * 60 * 1000,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
  },
});
