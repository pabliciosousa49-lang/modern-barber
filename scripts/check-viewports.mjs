/**
 * Captura o site + o modal de agendamento em larguras de referência
 * (mobile a desktop), checando ausência de rolagem horizontal indevida.
 * Só local — não é parte do runtime do site, é uma ferramenta de QA.
 * Requer: npm run dev (ou dev-server.mjs) já rodando, e
 * `npx playwright install chromium` feito uma vez.
 *
 * Uso: node scripts/check-viewports.mjs [baseUrl] [outDir]
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://127.0.0.1:3800';
const OUT_DIR = process.argv[3] ?? path.join(process.cwd(), '.viewport-check');
mkdirSync(OUT_DIR, { recursive: true });

const larguras = [320, 375, 390, 430, 768, 1024, 1440];
const browser = await chromium.launch();
const resultados = [];

for (const width of larguras) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

  await page.goto(BASE, { waitUntil: 'load' });

  const scrollInfo = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  await page.screenshot({ path: path.join(OUT_DIR, `${width}-home.png`) });

  // No mobile, o botão do cabeçalho fica escondido por design do site
  // original (substituído pelo menu hambúrguer) — usar o primeiro gatilho
  // VISÍVEL, não necessariamente o primeiro no DOM.
  await page.locator('[data-pb-abrir-agendamento]:visible').first().click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT_DIR, `${width}-modal.png`) });

  const modalScrollInfo = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

  resultados.push({
    width,
    homeHorizontalScroll: scrollInfo.scrollWidth > scrollInfo.clientWidth,
    modalHorizontalScroll: modalScrollInfo.scrollWidth > modalScrollInfo.clientWidth,
    consoleErrors,
  });

  await page.close();
}

await browser.close();
console.log(JSON.stringify(resultados, null, 2));
console.log(`\nCapturas salvas em: ${OUT_DIR}`);
