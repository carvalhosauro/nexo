const paths = {
  check: 'm5 12 4 4L19 6',
  minus: 'M5 12h14',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  previous: 'm15 6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  more: 'M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  external: 'M14 4h6v6M20 4l-10 10M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  history: 'M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM16 16l5 5',
  queue: 'M3 13h5l2 3h4l2-3h5M6 5h12l3 8v6H3v-6z',
  new: 'M12 5v14M5 12h14',
  admin:
    'M3 7h9m6 0h3M3 17h3m6 0h9M18 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM12 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  decisions: 'm12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M10 12h11m-5-5 5 5-5 5',
  globe: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM2 12h20M12 2c-5 5-5 15 0 20 5-5 5-15 0-20Z',
  down: 'm6 9 6 6 6-6',
  filter: 'M3 6h18M6 12h12M10 18h4',
  email: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 7l9 6 9-6',
  dev: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  feature: 'M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9',
  in_force: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm-4 10 3 3 5-6',
  awaiting: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm0 5v5l3 2',
  open: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Z',
  contested: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20Zm0 5v6m0 4h.01',
  superseded: 'M4 7h16l-4-4m4 14H4l4 4',
  revoked: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM5 19 19 5',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  moon: 'M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10Z',
};

/** The same icon placed inside a drawing. */
export const DrawnIcon = (p: { name: keyof typeof paths; x: number; y: number; size: number }) => (
  <svg x={p.x} y={p.y} width={p.size} height={p.size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={paths[p.name]} />
  </svg>
);

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg class={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
