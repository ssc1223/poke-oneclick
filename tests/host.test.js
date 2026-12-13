import { describe, it, expect } from 'vitest';
import { isCashierHost } from '../src/shared/host.js';

describe('isCashierHost', () => {
  it('cashier.tw 與子網域通過', () => {
    expect(isCashierHost('cashier.tw')).toBe(true);
    expect(isCashierHost('x.cashier.tw')).toBe(true);
  });
  it('偽裝網域不通過', () => {
    expect(isCashierHost('evilcashier.tw')).toBe(false);
    expect(isCashierHost('cashier.tw.evil.com')).toBe(false);
  });
});
