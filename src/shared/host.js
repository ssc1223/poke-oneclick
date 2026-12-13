/** 是否為電小二網域：cashier.tw 本身或其子網域（evilcashier.tw、cashier.tw.evil.com 不算） */
export function isCashierHost(hostname) {
  return /(^|\.)cashier\.tw$/.test(hostname);
}
