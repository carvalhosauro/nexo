import type { FeatureCoverage, FeatureLink, Health } from '../decisions/coverage';
import { DrawnIcon } from './icon';
import type { View } from './layout';
import { linePath } from './map-lines';
import { ago, HEALTH_ICONS } from './parts';

type Node = { id: number; x: number; y: number; r: number; label: string };
type Group = {
  areaId: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  covered: number;
  total: number;
};

const CELL = { w: 120, h: 96 };
const COLUMNS = 5;
const PAD = 16;
const HEAD = 56;
const GAP = 20;
/** Room for the name of an area with a single feature. */
const MIN_COLUMNS = 2;

const cut = (text: string, max: number) => {
  const letters = Array.from(text);
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : text;
};

const radius = (decisions: number) => 10 + 5 * Math.sqrt(Math.min(decisions, 16));

function groupOf(features: FeatureCoverage[]): Omit<Group, 'x' | 'y'> {
  const { areaId = 0, area = '' } = features[0] ?? {};
  const columns = Math.max(MIN_COLUMNS, Math.min(COLUMNS, features.length));
  const w = columns * CELL.w + 2 * PAD;
  return {
    areaId,
    name: cut(area, Math.floor((w - 2 * PAD) / 9)),
    w,
    h: Math.ceil(features.length / COLUMNS) * CELL.h + HEAD + PAD,
    covered: features.filter((f) => f.inForce > 0).length,
    total: features.length,
  };
}

/** Keeps the board wider than tall however many areas there are. */
function widthFor(features: FeatureCoverage[]): number {
  const areas = new Set(features.map((f) => f.areaId)).size;
  return Math.max(1, Math.round(Math.sqrt(areas / 1.5))) * (COLUMNS * CELL.w + 2 * PAD + GAP);
}

/** Areas side by side, wrapping when a row is full. Order comes from ids, so nothing jumps. */
export function mapLayout(
  features: FeatureCoverage[],
  width = widthFor(features),
): { nodes: Node[]; groups: Group[]; width: number; height: number } {
  const sorted = [...features].sort((a, b) => a.areaId - b.areaId || a.id - b.id);
  const nodes: Node[] = [];
  const groups: Group[] = [];
  let [x, y, rowHeight] = [0, 0, 0];
  for (const areaId of new Set(sorted.map((f) => f.areaId))) {
    const own = sorted.filter((f) => f.areaId === areaId);
    const group = groupOf(own);
    if (x > 0 && x + group.w > width) [x, y, rowHeight] = [0, y + rowHeight + GAP, 0];
    groups.push({ ...group, x, y });
    for (const [i, f] of own.entries()) {
      nodes.push({
        id: f.id,
        x: x + PAD + ((i % COLUMNS) + 0.5) * CELL.w,
        y: y + HEAD + Math.floor(i / COLUMNS) * CELL.h + 34,
        r: radius(f.decisions),
        label: cut(f.name, 18),
      });
    }
    x += group.w + GAP;
    rowHeight = Math.max(rowHeight, group.h);
  }
  const used = Math.max(0, ...groups.map((g) => g.x + g.w));
  return { nodes, groups, width: used, height: y + rowHeight };
}

/** "Cupom: Registrada, 3 decisões, última decisão há 2 meses" */
function nameOf(view: View, f: FeatureCoverage, now: Date): string {
  const { t } = view;
  const facts = [t(`health.${f.health}`)];
  if (f.activity) facts.push(t(`activity.${f.activity}`));
  if (f.decisions > 0) {
    facts.push(t(f.decisions === 1 ? 'features.one' : 'features.many', { n: f.decisions }));
  }
  if (f.lastDecision) {
    facts.push(t('features.last', { ago: ago(view, f.lastDecision, now) }).toLowerCase());
  }
  return `${f.name}: ${facts.join(', ')}`;
}

function Circle({ node, health }: { node: Node; health: Health }) {
  const size = Math.min(18, node.r * 1.2);
  return (
    <>
      <circle cx={node.x} cy={node.y} r={node.r} />
      <DrawnIcon
        name={HEALTH_ICONS[health]}
        x={node.x - size / 2}
        y={node.y - size / 2}
        size={size}
      />
    </>
  );
}

export function CoverageMap(props: {
  view: View;
  features: FeatureCoverage[];
  links: FeatureLink[];
  now: Date;
}) {
  const { view, features, links, now } = props;
  const { nodes, groups, width, height } = mapLayout(features);
  const at = new Map(nodes.map((n) => [n.id, n]));
  const byId = new Map(features.map((f) => [f.id, f]));
  return (
    <svg class="map" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
      <title>{view.t('map.title')}</title>
      {groups.map((g) => (
        <rect class="area" x={g.x} y={g.y} width={g.w} height={g.h} rx="10" />
      ))}
      {links.map(({ from, to, kind }) => {
        const [a, b] = [at.get(from), at.get(to)];
        const others = nodes.filter((n) => n !== a && n !== b);
        return a && b && <path class={`link ${kind}`} d={linePath(a, b, others)} />;
      })}
      {groups.map((g) => (
        <>
          <text class="area-name" x={g.x + PAD} y={g.y + 25}>
            {g.name}
          </text>
          <text class="area-count" x={g.x + PAD} y={g.y + 43}>
            {view.t('map.covered', { covered: g.covered, total: g.total })}
          </text>
        </>
      ))}
      {nodes.map((n) => {
        const f = byId.get(n.id);
        return (
          f && (
            <a
              href={`/f/${n.id}`}
              aria-label={nameOf(view, f, now)}
              data-pop={`node-${n.id}`}
              data-name={f.name}
              data-sub={`${f.area} · ${view.t(`health.${f.health}`)}`}
              class={`node health-${f.health} ${f.activity ?? ''}`}
            >
              <title>{nameOf(view, f, now)}</title>
              {/* The whole cell answers to a finger, not only the circle. */}
              <rect class="hit" x={n.x - CELL.w / 2} y={n.y - 34} width={CELL.w} height={CELL.h} />
              <Circle node={n} health={f.health} />
              <text x={n.x} y={n.y + 48}>
                {n.label}
              </text>
            </a>
          )
        );
      })}
    </svg>
  );
}
