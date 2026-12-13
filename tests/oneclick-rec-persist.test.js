// @vitest-environment jsdom
// 記錄中的餐點存在 sessionStorage：重新整理後再按書籤可恢復
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { polyfillOffsetParent } from './setup-dom.js';
import { mountMockShop } from '../mock/mock-shop.js';
import { runOneClick, REC_TTL } from '../src/bookmarklet/oneclick-app.js';
import { cta } from '../src/bookmarklet/dom.js';
import { decodeInput } from '../src/shared/codec.js';
import cats from '../mock/menu-data.json';

const KEY = 'pokeOneClick.rec.v1';
const PWA = 'https://example.test/poke-oneclick/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const openCard = (name) => [...document.querySelectorAll('[data-testid^="menuItems-item"]')].find((c) => c.querySelector('div[style*="web-text-md"]').textContent === name).click();
const panelText = () => [...document.querySelectorAll('[data-poke-oneclick]')].map((h) => h.shadowRoot.textContent).join('|');
const findButton = (t) => [...document.querySelectorAll('[data-poke-oneclick]')].flatMap((h) => [...h.shadowRoot.querySelectorAll('button')]).find((b) => b.textContent.includes(t));
const base = (x) => ({ pwaUrl: PWA, scale: 0.01, skipHostCheck: true, report: false, recOpts: { timeout: 200, interval: 10 }, open: () => ({}), ...x });
const closeMenu = (m) => m.root.querySelector('[data-act=close]').click();
const addItem = async (name) => {
  openCard(name);
  document.querySelector('#itemModal [data-testid^=attributeQuantityEditor-add]').click();
  cta().click();
  await wait(50);
};
// 模擬整頁重新整理：記憶體與畫面清掉，sessionStorage 保留
const reload = () => {
  if (window.__pokeRec) { window.__pokeRec.stop(); window.__pokeRec = null; }
  document.querySelectorAll('[data-poke-oneclick]').forEach((e) => e.remove());
  document.body.innerHTML = '';
  mountMockShop(document, cats, { announcement: false });
};
const startAndAdd2 = async () => {
  mountMockShop(document, cats, { announcement: false });
  await runOneClick(base({ onMenu: closeMenu }));
  await addItem('麥茶');
  await addItem('麥茶');
  expect(window.__pokeRec.list).toHaveLength(2);
};

beforeAll(() => polyfillOffsetParent(window));
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); history.replaceState(null, '', '/'); });
afterEach(() => {
  vi.restoreAllMocks();
  if (window.__pokeRec) { window.__pokeRec.stop(); window.__pokeRec = null; }
  document.querySelectorAll('[data-poke-oneclick]').forEach((e) => e.remove());
});

describe('記錄持久化（sessionStorage）', () => {
  it('記錄 2 項 → reload → 再按書籤：恢復 2 項、顯示記錄中面板並可繼續記錄', async () => {
    await startAndAdd2();
    reload();
    const res = await runOneClick(base());
    expect(res.action).toBe('resume');
    expect(window.__pokeRec.list).toHaveLength(2);
    expect(panelText()).toContain('記錄中：已記住 2 份');
    await addItem('麥茶');
    expect(window.__pokeRec.list).toHaveLength(3);
    expect(JSON.parse(sessionStorage.getItem(KEY)).list).toHaveLength(3);
    const open = vi.fn(() => ({}));
    expect((await runOneClick(base({ open }))).action).toBe('save');
    expect(decodeInput(open.mock.calls[0][0]).sets[0].items).toHaveLength(3);
  });

  it('只開選單、沒記到餐點 → reload → 再按書籤：仍顯示選單', async () => {
    mountMockShop(document, cats, { announcement: false });
    await runOneClick(base({ onMenu: closeMenu }));
    reload();
    let menu = null;
    const res = await runOneClick(base({ onMenu: (m) => { menu = m; closeMenu(m); } }));
    expect(res.action).toBe('menu');
    expect(menu).toBeTruthy();
    expect(panelText()).not.toContain('已恢復');
  });

  it('超過 3 小時過期 → 提示已遺失、清掉舊資料、重新開始記錄', async () => {
    await startAndAdd2();
    reload();
    const s = JSON.parse(sessionStorage.getItem(KEY));
    sessionStorage.setItem(KEY, JSON.stringify({ ...s, at: Date.now() - REC_TTL - 1000 }));
    const res = await runOneClick(base({ onMenu: closeMenu }));
    expect(res.action).toBe('menu');
    expect(panelText()).toContain('先前的記錄已遺失');
    expect(window.__pokeRec.list).toHaveLength(0);
    expect(JSON.parse(sessionStorage.getItem(KEY)).list).toEqual([]);
  });

  it.each([
    ['壞 JSON', '{oops'],
    ['不是物件', '"x"'],
    ['list 不是陣列', JSON.stringify({ at: Date.now(), list: 5 })],
    ['品項格式錯', JSON.stringify({ at: Date.now(), list: [{ qty: 1 }] })],
    ['at 缺漏', JSON.stringify({ list: [] })],
    ['at 在未來', JSON.stringify({ at: Date.now() + 1e9, list: [] })],
  ])('壞資料（%s）→ 提示已遺失、書籤不壞', async (_n, raw) => {
    mountMockShop(document, cats, { announcement: false });
    sessionStorage.setItem(KEY, raw);
    const res = await runOneClick(base({ onMenu: closeMenu }));
    expect(res.action).toBe('menu');
    expect(panelText()).toContain('先前的記錄已遺失');
    expect(JSON.parse(sessionStorage.getItem(KEY)).list).toEqual([]);
  });

  it('存成餐點後清掉 sessionStorage 的 key', async () => {
    await startAndAdd2();
    expect(sessionStorage.getItem(KEY)).not.toBeNull();
    expect((await runOneClick(base())).action).toBe('save');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('按「停止」後清掉 sessionStorage 的 key', async () => {
    await startAndAdd2();
    findButton('停止').click();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(window.__pokeRec).toBeNull();
  });

  it('sessionStorage 丟例外 → 退回只用記憶體，不報錯', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('denied'); });
    mountMockShop(document, cats, { announcement: false });
    expect((await runOneClick(base({ onMenu: closeMenu }))).action).toBe('menu');
    await addItem('麥茶');
    expect(window.__pokeRec.list).toHaveLength(1);
    expect((await runOneClick(base())).action).toBe('save');
  });
});
