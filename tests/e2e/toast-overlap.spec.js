import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const harnessPath = join(root, 'tests/e2e/fixtures/harness-toast.js');

test.beforeAll(async () => {
  mkdirSync(dirname(harnessPath), { recursive: true });
  await build({
    entryPoints: [join(root, 'tests/e2e/harness-toast.js')],
    bundle: true,
    format: 'iife',
    outfile: harnessPath,
    target: ['es2018'],
    charset: 'utf8',
    legalComments: 'none',
  });
});

test('toast 顯示時仍可點「記錄中」面板的按鈕（即使畫面很矮、兩者重疊）', async ({ page }) => {
  await page.setContent('<!doctype html><html lang="zh-Hant"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><main>測試頁</main></body></html>');
  // 視窗很矮，讓右上角面板與底部 toast 在版面上重疊
  await page.setViewportSize({ width: 390, height: 90 });
  await page.addScriptTag({ path: harnessPath });
  await page.evaluate(() => window.runBarWithToast());
  await expect(page.getByText('一鍵點餐執行中，請稍候…')).toBeVisible();

  // tap() 會檢查該點確實由按鈕接收事件；被 toast 蓋住就會逾時失敗
  await page.getByRole('button', { name: '存成餐點' }).tap();
  await page.getByRole('button', { name: '停止' }).tap();
  expect(await page.evaluate(() => window.__clicks)).toEqual(['save', 'stop']);
});
