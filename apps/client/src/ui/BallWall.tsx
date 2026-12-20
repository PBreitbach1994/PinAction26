import { useMemo, useState } from 'preact/hooks';
import { BALLS, COVER_PHYSICS, type BallSpec, type Coverstock } from '@pinaction/core';
import { hookRating, RatingBars, SpecTable } from './Equipment';
import { TestDrive } from './TestDrive';

/**
 * Every ball, with filters and full specs. Used to browse, to pick balls for
 * a bag, and as the career pro shop (`action`).
 */
export function BallWall({
  action,
  onClose,
  title = 'Ball wall',
  note,
}: {
  action?: { label: (b: BallSpec) => string; disabled?: (b: BallSpec) => string | null; run: (b: BallSpec) => void };
  onClose: () => void;
  title?: string;
  note?: string;
}) {
  const [brand, setBrand] = useState('all');
  const [cover, setCover] = useState<'all' | Coverstock>('all');
  const [sort, setSort] = useState<'brand' | 'hook' | 'price'>('brand');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  /** Balls picked for the test drive (up to three), and whether it's showing. */
  const [drive, setDrive] = useState<string[]>([]);
  const [driving, setDriving] = useState(false);
  const brands = useMemo(() => [...new Set(BALLS.map((b) => b.brand))].sort(), []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (b: (typeof BALLS)[number]) => {
    const text = `${b.brand} ${b.name} ${b.coreName ?? ''} ${b.coverstockName ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const list = BALLS.filter(
    (b) => (brand === 'all' || b.brand === brand) && (cover === 'all' || b.coverstock === cover) && matches(b),
  ).sort((a, b) =>
    sort === 'hook'
      ? hookRating(b) - hookRating(a)
      : sort === 'price'
        ? (a.price ?? 0) - (b.price ?? 0)
        : a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name),
  );

  return (
    <div class="screen ball-wall">
      <h2>{title}</h2>
      {note && <p class="muted">{note}</p>}
      {driving && drive.length > 0 && (
        <TestDrive ballIds={drive} onClose={() => setDriving(false)} onRemove={(id) => setDrive(drive.filter((x) => x !== id))} />
      )}
      {drive.length > 0 && !driving && (
        <div class="test-drive-bar">
          <span>Test drive: {drive.map((id) => BALLS.find((b) => b.id === id)?.name).join(', ')}</span>
          <button class="primary" onClick={() => setDriving(true)}>
            Test drive ({drive.length})
          </button>
          <button class="link" onClick={() => setDrive([])}>
            Clear
          </button>
        </div>
      )}
      <div class="filters">
        <input
          type="search"
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
          placeholder="Search balls"
          aria-label="Search balls"
        />
        <select value={brand} onChange={(e) => setBrand(e.currentTarget.value)} aria-label="Brand">
          <option value="all">All brands</option>
          {brands.map((b) => (
            <option value={b} key={b}>
              {b}
            </option>
          ))}
        </select>
        <select value={cover} onChange={(e) => setCover(e.currentTarget.value as Coverstock)} aria-label="Coverstock">
          <option value="all">All coverstocks</option>
          {(Object.keys(COVER_PHYSICS) as Coverstock[]).map((c) => (
            <option value={c} key={c}>
              {COVER_PHYSICS[c].label}
            </option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setSort(e.currentTarget.value as typeof sort)} aria-label="Sort">
          <option value="brand">Sort by brand</option>
          <option value="hook">Most hook first</option>
          <option value="price">Cheapest first</option>
        </select>
      </div>
      <p class="muted small">{list.length} balls</p>
      <ul class="ball-grid">
        {list.map((b) => {
          const blocked = action?.disabled?.(b) ?? null;
          return (
            <li key={b.id} class={`ball-card${open === b.id ? ' open' : ''}`}>
              <button class="ball-card-head" onClick={() => setOpen(open === b.id ? null : b.id)} aria-expanded={open === b.id}>
                <span
                  class="ball-swatch"
                  style={{ background: `radial-gradient(circle at 30% 30%, ${b.colors[1]}, ${b.colors[0]} 55%, ${b.colors[2]})` }}
                />
                <span class="ball-card-text">
                  <span class="ball-brand">{b.brand}</span>
                  <span class="ball-name">{b.name}</span>
                  <span class="muted small">
                    {COVER_PHYSICS[b.coverstock].label} · hook {hookRating(b)}
                  </span>
                </span>
                {b.price != null && <span class="ball-price">${b.price}</span>}
              </button>
              {open === b.id && (
                <div class="ball-card-body">
                  <p>{b.description}</p>
                  <RatingBars ball={b} />
                  <SpecTable ball={b} />
                  {b.sourceUrl && (
                    <a class="small" href={b.sourceUrl} target="_blank" rel="noopener noreferrer">
                      {b.specFrom === 'retailer' ? 'Specs source (retailer: the maker publishes none)' : 'Specs source'}
                    </a>
                  )}
                  <button
                    disabled={!drive.includes(b.id) && drive.length >= 3}
                    onClick={() => {
                      setDriving(false);
                      setDrive(drive.includes(b.id) ? drive.filter((x) => x !== b.id) : [...drive, b.id]);
                    }}
                  >
                    {drive.includes(b.id) ? 'Remove from test drive' : drive.length >= 3 ? 'Test drive full (3)' : 'Add to test drive'}
                  </button>
                  {action && (
                    <button class="primary" disabled={!!blocked} title={blocked ?? undefined} onClick={() => action.run(b)}>
                      {blocked ?? action.label(b)}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button onClick={onClose}>Back</button>
    </div>
  );
}
