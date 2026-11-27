/**
 * Several transitions from a state back into itself (core/flow-elk.ts): each drawn as its own loop,
 * labels apart. The drone's IMU calibration had two on Collecting, drawn as one, labels on top.
 */
import { describe, expect, it } from 'vitest';
import { layoutFlowElk } from '../src/core/flow-elk';
import type { FlowEdge, FlowNode } from '../src/core/flow';

describe('self-loops', () => {
  it('nests two loops on one state and keeps their labels apart', async () => {
    const nodes: FlowNode[] = [
      { id: 'collecting', w: 160, h: 50, shape: 'box' },
      { id: 'done', w: 160, h: 50, shape: 'box' },
    ] as FlowNode[];
    const edges: FlowEdge[] = [
      { from: 'collecting', to: 'collecting', label: 'sample fed' },
      { from: 'collecting', to: 'collecting', label: 'gyro moving (discard)' },
      { from: 'collecting', to: 'done', label: 'still and level' },
      { from: 'done', to: 'collecting', label: 'recalibrate' },
    ] as FlowEdge[];
    const l = await layoutFlowElk(nodes, edges);
    const [a, b] = l.routes.filter((r) => r.edge < 2);
    expect(JSON.stringify(a!.points)).not.toBe(JSON.stringify(b!.points));
    expect(Math.abs(a!.label!.y - b!.label!.y)).toBeGreaterThanOrEqual(14);
  });
});
