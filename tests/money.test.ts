import { describe, expect, it } from 'vitest';
import { isCurrency } from '../shared/money.ts';

describe('isCurrency', () => {
  it.each(['CNY', 'USD', 'JPY'])('接受币种代码 %s', (code) => {
    expect(isCurrency(code)).toBe(true);
  });
  it.each(['toString', 'constructor', 'hasOwnProperty', '__proto__'])('拒绝原型链上的属性名 %s', (name) => {
    expect(isCurrency(name)).toBe(false);
  });
});
