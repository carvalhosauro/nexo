import { expect, test } from 'bun:test';
import { bendFor, linePath, pointsOf } from '../src/web/map-lines';

const spot = (x: number, y = 0, r = 25) => ({ x, y, r });
const nearest = (bend: number, a: { x: number; y: number }, b: typeof a, o: typeof a) =>
  Math.min(...pointsOf(a, b, bend).map((p) => Math.hypot(p.x - o.x, p.y - o.y)));

test('neighbours are joined by a straight line', () => {
  expect(linePath(spot(0), spot(120), [spot(240)])).toBe('M0 0L120 0');
});

test('a line goes around every circle between its ends, whatever the distance', () => {
  for (const count of [2, 3, 5, 9]) {
    const row = Array.from({ length: count + 1 }, (_, i) => spot(i * 120));
    const [a, b] = [spot(0), spot(count * 120)];
    const between = row.slice(1, -1);
    const bend = bendFor(a, b, between);
    expect(bend).toBeGreaterThan(0); // upwards: the names are below
    for (const o of between) expect(nearest(bend, a, b, o)).toBeGreaterThan(o.r);
    expect(linePath(a, b, between)).toContain('C');
  }
});

test('the direction of the link does not change the side it bends to', () => {
  const between = [spot(120)];
  const top = (bend: number, a = spot(0), b = spot(240)) =>
    Math.min(...pointsOf(a, b, bend).map((p) => p.y));
  expect(top(bendFor(spot(0), spot(240), between))).toBeLessThan(-30);
  expect(top(bendFor(spot(240), spot(0), between), spot(240), spot(0))).toBeLessThan(-30);
});

test('columns and diagonals go around too', () => {
  for (const [b, middle] of [
    [spot(0, 192), spot(0, 96)],
    [spot(240, 192), spot(120, 96)],
  ] as const) {
    const bend = bendFor(spot(0), b, [middle]);
    expect(nearest(bend, spot(0), b, middle)).toBeGreaterThan(middle.r);
  }
});

test('with no way around, it still draws the line that crosses the fewest', () => {
  const wall = Array.from({ length: 21 }, (_, i) => spot(120, (i - 10) * 40));
  expect(linePath(spot(0), spot(240), wall)).toStartWith('M0 0');
});
