// Playwright 用：模擬「記錄中」面板與 toast 同時顯示
import { h, mount, toast } from '../../src/bookmarklet/ui.js';

window.runBarWithToast = () => {
  window.__clicks = [];
  mount(
    h('div', { class: 'btns' },
      h('button', { type: 'button', onclick: () => window.__clicks.push('stop') }, '停止'),
      h('button', { class: 'pri', type: 'button', onclick: () => window.__clicks.push('save') }, '存成餐點')),
    { bar: true });
  toast('一鍵點餐執行中，請稍候…', 60000);
};
