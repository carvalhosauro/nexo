export type Point = { x: number; y: number };
type Spot = Point & { r: number };

/** How far a line bends, from the least to the most. The sign says to which side. */
const BENDS = [0, 48, -48, 72, -72, 96, -96, 128, -128, 176, -176];
const CLEARANCE = 5;
const STEPS = 48;

/** The two points that pull the curve, both moved to the same side of the straight line. */
function pulls(a: Point, b: Point, bend: number): [Point, Point] {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  // A positive bend goes up, away from the names under the circles.
  const up = b.x >= a.x ? 1 : -1;
  const x = (up * bend * (b.y - a.y)) / length;
  const y = (-up * bend * (b.x - a.x)) / length;
  return [
    { x: a.x + x, y: a.y + y },
    { x: b.x + x, y: b.y + y },
  ];
}

/** Points along the line, to see what it runs over. */
export function pointsOf(a: Point, b: Point, bend: number): Point[] {
  const [p, q] = pulls(a, b, bend);
  const at = (t: number, axis: 'x' | 'y') =>
    (1 - t) ** 3 * a[axis] +
    3 * (1 - t) ** 2 * t * p[axis] +
    3 * (1 - t) * t ** 2 * q[axis] +
    t ** 3 * b[axis];
  return Array.from({ length: STEPS + 1 }, (_, i) => ({
    x: at(i / STEPS, 'x'),
    y: at(i / STEPS, 'y'),
  }));
}

/** The smallest bend that runs over no other circle, or over the fewest when there is no way around. */
export function bendFor(a: Point, b: Point, others: Spot[]): number {
  const over = (bend: number) => {
    const points = pointsOf(a, b, bend);
    return others.filter((o) =>
      points.some((p) => Math.hypot(p.x - o.x, p.y - o.y) < o.r + CLEARANCE),
    ).length;
  };
  let best = { bend: 0, hits: Number.POSITIVE_INFINITY };
  for (const bend of BENDS) {
    const hits = over(bend);
    if (hits < best.hits) best = { bend, hits };
    if (hits === 0) break;
  }
  return best.bend;
}

export function linePath(a: Point, b: Point, others: Spot[]): string {
  const bend = bendFor(a, b, others);
  const xy = (p: Point) => `${Math.round(p.x)} ${Math.round(p.y)}`;
  if (bend === 0) return `M${xy(a)}L${xy(b)}`;
  const [p, q] = pulls(a, b, bend);
  return `M${xy(a)}C${xy(p)} ${xy(q)} ${xy(b)}`;
}
