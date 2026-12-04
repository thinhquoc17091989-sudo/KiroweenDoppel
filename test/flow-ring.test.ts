import { describe, expect, it } from 'vitest';
import { ringLayout } from '../src/core/flow-elk.ts';
import type { FlowEdge, FlowNode } from '../src/core/flow.ts';

const box = (id: string): FlowNode => ({ id, w: 130, h: 46, shape: 'box' });
const dot = (id: string): FlowNode => ({ id, w: 22, h: 22, shape: 'dot' });
const line = (from: string, to: string, label = ''): FlowEdge => ({ from, to, label });

describe('a state machine is drawn as a ring only when a ring reads', () => {
  it('draws a plain cycle with a way in and out as a ring', () => {
    const nodes = ['a', 'b', 'c', 'd'].map(box);
    const edges = [line('a', 'b'), line('b', 'c'), line('c', 'd'), line('d', 'a')];
    expect(ringLayout(nodes, edges)).not.toBeNull();
  });

  it('refuses a line straight across the ring', () => {
    const nodes = ['a', 'b', 'c', 'd'].map(box);
    const edges = [line('a', 'b'), line('b', 'c'), line('c', 'd'), line('d', 'a'), line('a', 'c')];
    expect(ringLayout(nodes, edges)).toBeNull();
  });

  it('refuses a machine with far more lines than states (the parking barrier)', () => {
    const nodes = [dot('[*]'), ...['closed', 'opening', 'open', 'closing', 'fault'].map(box), dot('[end]')];
    const edges = [
      line('[*]', 'closed'), line('[*]', 'open'), line('[*]', 'closing'), line('[*]', 'fault'),
      line('closed', 'opening'), line('closing', 'opening'), line('open', 'closing'), line('opening', 'closing'),
      line('opening', 'open'), line('closing', 'closed'), line('opening', 'fault'), line('closing', 'fault'), line('fault', '[end]'),
    ];
    expect(ringLayout(nodes, edges)).toBeNull();
  });
});
