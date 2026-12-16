// 「一鍵點餐」核心：比對菜單 → 依序開品項、勾選項、按「加入購物車」。
// 只模擬使用者點選，不呼叫任何 API，也絕對不會按「結帳」。
import {
  norm, rows, rowState, tap, visible, findCard, snapshotMenu, snapshotGroups,
  ackButton, cta, qsModal, numOf, setTextareaValue, modalShowsItem, anyModalOpen, closeModal,
  cards, dialogOf, goneFromScreen, hiddenOrRemoved, press,
} from './dom.js';
import { compareItems, compareOptions, resolveItems, resolveOptions } from '../shared/compare.js';

export function makeTiming(scale = 1) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms * scale));
  const until = async (f, ms) => {
    const t = Date.now();
    const limit = (ms || 8000) * scale;
    while (Date.now() - t < limit) {
      const v = f();
      if (v) return v;
      await sleep(150);
    }
    return f() || null;
  };
  return { sleep, until };
}

/** 依 seed 驗證過的方式設定一個群組：先取消不要的，再勾要的 */
async function applyGroup(groupEl, want, sleep) {
  const rs = rows(groupEl);
  for (const r of rs) {
    const need = want.filter((w) => w === r.title).length;
    const s = rowState(r.el);
    if (s.input) {
      if (s.input.type === 'checkbox' && s.input.checked && !need) { tap(s.input); await sleep(80); }
    } else {
      let guard = 0;
      while (rowState(r.el).n > need && guard++ < 20) { tap(rowState(r.el).minus()); await sleep(80); }
    }
  }
  for (const r of rs) {
    const need = want.filter((w) => w === r.title).length;
    if (!need) continue;
    const s = rowState(r.el);
    if (s.input) {
      if (!s.input.checked) { tap(s.input); await sleep(80); }
    } else {
      let guard = 0;
      while (rowState(r.el).n < need && guard++ < 20) { tap(rowState(r.el).plus); await sleep(80); }
    }
  }
}

// 公告相關的等待上限（毫秒，會乘上 scale）
const MENU_WAIT_MS = 8000; // 等菜單卡片或公告出現
const ACK_GONE_MS = 2500; // 按「我知道了」後等公告消失
const BACKDROP_GONE_MS = 2000; // 等遮罩淡出
const SETTLE_MS = 300; // 消失後再等一下，讓頁面恢復可點
const ACK_TRIES = 3; // 公告可能一個接一個跳出
const ANN_BLOCKED = '店家公告關不掉，請先手動按「我知道了」再試';

/**
 * 關掉店家「公告」視窗（按「我知道了」），並等它真的從畫面消失、遮罩淡出後才回傳。
 * 沒有公告就直接回傳，不會多等。
 * 回傳 { dismissed: 按掉幾個, blocked: 是否還有關不掉的公告 }
 */
export async function dismissAnnouncements({ sleep, until }) {
  let dismissed = 0;
  for (let i = 0; i < ACK_TRIES; i++) {
    const b = ackButton();
    if (!b) break;
    const box = dialogOf(b);
    press(b);
    let gone = await until(() => goneFromScreen(b) || goneFromScreen(box), ACK_GONE_MS);
    if (!gone) {
      // 按鈕沒反應：退而求其次，用視窗的關閉鈕或遮罩關掉
      const x = box.querySelector && box.querySelector('.btn-close, [aria-label=Close], [aria-label="關閉"]');
      if (x) press(x); else closeModal();
      gone = await until(() => goneFromScreen(b) || goneFromScreen(box), ACK_GONE_MS);
    }
    if (!gone) break;
    dismissed++;
    // 等淡出動畫：視窗移除／隱藏、遮罩消失，底下的菜單才點得到
    await until(() => hiddenOrRemoved(box) && !document.querySelector('.modal-backdrop'), BACKDROP_GONE_MS);
    await sleep(SETTLE_MS);
  }
  return { dismissed, blocked: !!ackButton() };
}

/**
 * 關掉執行前就開著（或卡住）的選項視窗。
 * 真實電小二：開著 .modal.show 時點不到後面的菜單卡片；若殘留視窗，
 * 後續會誤判「已打開」、改到錯的視窗，或 CTA 一直看得到而把成功加成失敗。
 */
export async function ensureModalsClosed({ sleep, until }, tries = 3) {
  for (let i = 0; i < tries; i++) {
    if (!anyModalOpen()) return true;
    // 開著的可能是公告（沒有 × 鈕、點遮罩也不會關），先用「我知道了」關
    if (ackButton()) {
      if ((await dismissAnnouncements({ sleep, until })).blocked) return false;
      continue;
    }
    closeModal();
    await sleep(200);
    const gone = await until(() => !anyModalOpen(), 2500);
    if (gone) return true;
  }
  return !anyModalOpen();
}

/**
 * 執行一鍵點餐。
 * set: { name, items }
 * confirm(issues, stage, item) → Promise<{ mode: 'skip'|'replace'|'cancel', picks }>
 * 回傳 { ok, bad, cancelled }
 */
export async function runRestore(set, { confirm, scale = 1, onProgress } = {}) {
  const timing = makeTiming(scale);
  const { sleep, until } = timing;
  const ok = [];
  const bad = [];

  // 頁面剛載入時菜單或公告可能還沒出現：先等其中一個，再把公告關掉
  if (!cards().length) await until(() => cards().length || ackButton(), MENU_WAIT_MS);
  if ((await dismissAnnouncements(timing)).blocked) {
    return { ok, bad: [ANN_BLOCKED], cancelled: false };
  }

  const menu = snapshotMenu();
  if (!menu.length) {
    return { ok, bad: ['頁面上找不到菜單，請確認是在電小二的點餐頁面'], cancelled: false };
  }
  let items = set.items;
  const itemIssues = compareItems(items, menu);
  if (itemIssues.length) {
    const r = await confirm(itemIssues, 'menu', null);
    if (!r || r.mode === 'cancel') return { ok, bad, cancelled: true };
    const res = resolveItems(items, itemIssues, r.mode, r.picks);
    items = res.items;
    res.skipped.forEach((x) => bad.push(`${x.item}（已略過）`));
  }

  for (let i = 0; i < items.length; i++) {
    let it = items[i];
    onProgress && onProgress(i, items.length, it);
    // 公告可能晚一點才跳出來（例如比對菜單、等使用者確認的時候）
    const ann = await dismissAnnouncements(timing);
    if (ann.blocked) {
      bad.push(`${it.item}（${ANN_BLOCKED}）`);
      break;
    }

    // 每一份開始前先清掉殘留視窗（含使用者手動先開的）
    const cleared = await ensureModalsClosed({ sleep, until });
    if (!cleared) {
      bad.push(`${it.item}（無法關閉已開啟的選項視窗，請先手動關掉再試）`);
      break;
    }

    const card = findCard(it.item);
    if (!card) { bad.push(`${it.item}（菜單找不到）`); continue; }
    tap(card);
    // 等到 CTA；若品名可讀且明確是別的品項則繼續等（殘留視窗）。
    // 比對不到／逾時但 CTA 已在 → 保底照舊版繼續，不要卡死。
    const waitOpened = () => until(() => {
      if (!visible(cta())) return null;
      if (modalShowsItem(it.item) === false) return null;
      return cta();
    }, 3000);
    let opened = await waitOpened();
    // 點卡片時公告剛好跳出來擋住：關掉公告再點一次
    if (!opened && ackButton() && !(await dismissAnnouncements(timing)).blocked) {
      tap(card);
      opened = await waitOpened();
    }
    if (!opened && visible(cta())) opened = cta();
    if (!opened) { bad.push(`${it.item}（選項視窗沒開）`); continue; }
    await sleep(500);

    let gs = snapshotGroups();
    const optIssues = compareOptions(it, gs);
    if (optIssues.length) {
      const r = await confirm(optIssues, 'options', it);
      if (!r || r.mode === 'cancel') {
        const closed = closeModal();
        await ensureModalsClosed({ sleep, until });
        return { ok, bad, cancelled: true, modalLeftOpen: !closed || anyModalOpen() };
      }
      it = resolveOptions(it, optIssues, r.mode, r.picks);
      gs = snapshotGroups();
    }

    const miss = [];
    for (const gt of Object.keys(it.options || {})) {
      const want = it.options[gt].map(norm);
      const g = gs.find((x) => x.title === norm(gt));
      if (!g) { if (want.length) miss.push(`[${gt}]`); continue; }
      want.forEach((w) => { if (!g.options.some((o) => o.name === w)) miss.push(`${gt}:${w}`); });
      await applyGroup(g.el, want, sleep);
    }

    const qe = qsModal('[data-testid^="attributeQuantityEditor-add"]');
    let g3 = 0;
    while (qe && (numOf(qsModal('[data-testid^="attributeQuantityEditor-edit"]')) || 1) < (it.qty || 1) && g3++ < 20) {
      tap(qe);
      await sleep(100);
    }
    const c = qsModal('textarea[data-testid=comment]');
    if (c && it.comment) setTextareaValue(c, it.comment);

    await sleep(200);
    tap(cta());
    // 以「.modal.show 消失」為準，避免殘留視窗／其他 CTA 造成「已加入卻判失敗」
    let closed = await until(() => !anyModalOpen() || !!ackButton(), 5000);
    // 公告在這時才跳出來：先關掉公告，再確認選項視窗有沒有關
    if (ackButton()) {
      await dismissAnnouncements(timing);
      closed = await until(() => !anyModalOpen(), 5000);
    }
    if (!closed) {
      bad.push(`${it.item}（無法加入，可能有必選項沒選到${miss.length ? '：' + miss.join('、') : ''}）`);
      await ensureModalsClosed({ sleep, until });
      break;
    }
    ok.push(`${it.item} x${it.qty || 1}${miss.length ? '（找不到：' + miss.join('、') + '）' : ''}`);
    await sleep(700);
  }
  return { ok, bad, cancelled: false };
}
