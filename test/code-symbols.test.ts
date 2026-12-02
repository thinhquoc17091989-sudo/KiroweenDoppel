/**
 * The functions a file's change touched (core/code-symbols.ts), for its row in Compare's Code tab:
 * new, changed, gone, read from a zero-context diff and the newer text, per language.
 */
import { describe, expect, it } from 'vitest';
import { defName, symbolsOfChange } from '../src/core/code-symbols';

describe('the name a line defines', () => {
  it('reads Python, JavaScript and TypeScript, and C-like languages', () => {
    expect(defName('    async def _charge_with_retry(self, card):', 'a.py')).toBe('_charge_with_retry');
    expect(defName('class PriceBreakdown:', 'a.py')).toBe('PriceBreakdown');
    expect(defName('export async function weekendSurcharge(total) {', 'a.ts')).toBe('weekendSurcharge');
    expect(defName('const holdFor = (seat) => {', 'a.js')).toBe('holdFor');
    expect(defName('  release(hold: Hold): void {', 'a.ts')).toBe('release');
    expect(defName('static int gate_open(struct gate *g)', 'gate.c')).toBe('gate_open');
    expect(defName('pub fn arm(&mut self) -> bool {', 'a.rs')).toBe('arm');
    expect(defName('func (g *Gate) Open() error {', 'a.go')).toBe('Open');
  });

  it('takes no call, statement or keyword for a definition', () => {
    expect(defName('    checkout(basket)', 'a.py')).toBeNull();
    expect(defName('  if (x) {', 'a.ts')).toBeNull();
    expect(defName('gate_open(&g);', 'gate.c')).toBeNull();
    expect(defName('    while (busy) {', 'gate.c')).toBeNull();
    expect(defName('Sum(1, 2)', 'notes.txt')).toBeNull();
  });
});

describe('a change, said as its definitions', () => {
  const text = ['import time', '', 'def price_basket(items, booking):', '    subtotal = 1', '    fee = 0', '    return subtotal + fee', '', 'def weekend_surcharge(subtotal, slot):', '    return 0', ''].join('\n');

  it('says new, changed and gone, the changed ones by the definition above the line', () => {
    const diff = ['@@ -0,0 +1 @@', '+import time', '@@ -5 +5 @@', '-    fee = 2', '+    fee = 0', '@@ -7,2 +7,3 @@', '-def old_fee(x):', '-    return 2', '+', '+def weekend_surcharge(subtotal, slot):', '+    return 0'].join('\n');
    expect(symbolsOfChange('pricing.py', diff, text)).toEqual({ added: ['weekend_surcharge'], changed: ['price_basket'], gone: ['old_fee'] });
  });

  it('places lines only removed after the line before them, in the definition there', () => {
    const diff = ['@@ -6 +5,0 @@', '-    tax = 1'].join('\n');
    expect(symbolsOfChange('pricing.py', diff, text).changed).toEqual(['price_basket']);
  });
});
