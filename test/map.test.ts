import { expect, test } from 'bun:test';
import { type FeatureCoverage, todos } from '../src/decisions/coverage';
import { mapLayout } from '../src/web/map';

let id = 0;
function covered(over: Partial<FeatureCoverage> = {}): FeatureCoverage {
  id += 1;
  return {
    id,
    name: `Feature ${id}`,
    areaId: 1,
    area: 'Loja',
    decisions: 1,
    inForce: 1,
    health: 'recorded',
    lastDecision: '2026-12-01',
    gaps: [],
    activity: null,
    ...over,
  };
}
const many = (n: number, over: Partial<FeatureCoverage> = {}) =>
  Array.from({ length: n }, () => covered(over));
const gap = (kind: FeatureCoverage['gaps'][number]['kind']) => ({
  kind,
  number: 1,
  title: 'Regra',
  pending: [],
});

test('what is missing starts with work that records nothing', () => {
  const empty = { health: 'empty' as const, decisions: 0, inForce: 0, lastDecision: null };
  const list = [
    covered(empty),
    covered({ gaps: [gap('no_rationale'), gap('open'), gap('asked')] }),
    covered({ gaps: [gap('contested'), gap('waiting')] }),
    covered({ gaps: [gap('conflict')] }),
    covered({ ...empty, activity: 'unrecorded' }),
    covered({ activity: 'idle' }),
  ];
  expect(todos(list).map((t) => t.kind)).toEqual([
    'unrecorded',
    'contested',
    'conflict',
    'waiting',
    'no_rationale',
    'open',
    'asked',
    'empty',
  ]);
});

test('nodes and groups never overlap', () => {
  const big = { decisions: 16 };
  const list = [
    ...many(1, { ...big, areaId: 1 }),
    ...many(7, { ...big, areaId: 2 }),
    ...many(30, { ...big, areaId: 3 }),
    ...many(2, { ...big, areaId: 4 }),
  ];
  const { nodes, groups, width, height } = mapLayout(list);
  expect(nodes).toHaveLength(40);
  for (const [i, a] of nodes.entries())
    for (const b of nodes.slice(i + 1))
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r);
  for (const [i, a] of groups.entries()) {
    expect(a.x + a.w).toBeLessThanOrEqual(width);
    expect(a.y + a.h).toBeLessThanOrEqual(height);
    for (const b of groups.slice(i + 1))
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(
        true,
      );
  }
});

test('each node is inside the group of its area', () => {
  const list = [...many(6, { decisions: 16, areaId: 1 }), ...many(2, { decisions: 16, areaId: 2 })];
  const { nodes, groups } = mapLayout(list);
  const inside = list.map((f) => {
    const n = nodes.find((x) => x.id === f.id) ?? { x: 0, y: 0, r: 0 };
    const g = groups.find((x) => x.areaId === f.areaId) ?? { x: 0, y: 0, w: 0, h: 0 };
    const [dx, dy] = [n.x - g.x, n.y - g.y];
    return Math.min(dx - n.r, dy - n.r, g.w - dx - n.r, g.h - dy - n.r) >= 0;
  });
  expect(inside).toEqual(list.map(() => true));
});

test('a new feature does not move the others of its area', () => {
  const list = many(6);
  const before = mapLayout(list).nodes;
  // Names decide the order of the list, never of the map.
  const after = mapLayout([covered({ name: 'Aaa' }), ...list]).nodes;
  for (const n of before) expect(after).toContainEqual(n);
});

test('size grows with decisions up to a limit', () => {
  const radius = (decisions: number) => mapLayout([covered({ decisions })]).nodes[0]?.r;
  expect(radius(0)).toBe(10);
  expect(radius(1)).toBe(15);
  expect(radius(16)).toBe(30);
  expect(radius(400)).toBe(30);
});

test('a long name is cut, and the group counts what is in force', () => {
  const long = covered({ name: 'Cadastro de produtos com variações' });
  const { nodes, groups } = mapLayout([long, covered({ inForce: 0 })]);
  expect(nodes[0]?.label).toBe('Cadastro de produ…');
  expect(nodes[0]?.label).toHaveLength(18);
  expect(groups[0]).toMatchObject({ covered: 1, total: 2 });
});
