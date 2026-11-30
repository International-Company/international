'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/ui/utils';

/**
 * The audit's charts: one series each, drawn in plain SVG — a line for how
 * sound the days were, bars for how much was found — with a tooltip on hover.
 * Time runs left to right in both languages, as figures are read.
 */

export interface Point {
  label: string;
  value: number | null;
  /** A second line in the tooltip. */
  sub?: string;
}

/** The width the chart is given, so it is drawn at its real size and its text stays the size of text. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(240, Math.round(node.getBoundingClientRect().width)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** A day's label where there is room: every few, and the last only when it does not crowd the one before. */
const labelled = (index: number, count: number, every: number) =>
  index % every === 0 || (index === count - 1 && (count - 1) % every >= every * 0.6);

/** How sound, day by day: 0–100, the 90 line marked; days without work leave a gap. */
export function ScoreLine({ points, height = 190, unit = '٪' }: { points: Point[]; height?: number; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [box, W] = useWidth();
  const pad = { top: 12, bottom: 24, left: 30, right: 10 };
  const innerW = W - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const x = (index: number) => pad.left + (points.length <= 1 ? innerW / 2 : (index / (points.length - 1)) * innerW);
  const y = (value: number) => pad.top + innerH - (value / 100) * innerH;

  // The line, broken where a day had no work.
  const segments: string[] = [];
  let current = '';
  points.forEach((point, index) => {
    if (point.value === null) {
      if (current) segments.push(current);
      current = '';
      return;
    }
    current += `${current ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`;
  });
  if (current) segments.push(current);
  const lone = points.map((point, index) => ({ point, index })).filter(({ point, index }) => point.value !== null && points[index - 1]?.value == null && points[index + 1]?.value == null);
  const every = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(W / 70))));
  const shown = hover !== null ? points[hover] : null;

  return (
    <div ref={box} className="relative" dir="ltr">
      <svg width={W} height={height} className="block" onMouseLeave={() => setHover(null)} role="img">
        {[0, 50, 90, 100].map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={W - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              className={tick === 90 ? 'stroke-success/50' : 'stroke-border-subtle'}
              strokeDasharray={tick === 90 ? '4 4' : undefined}
              strokeWidth={1}
            />
            <text x={pad.left - 6} y={y(tick) + 3} textAnchor="end" className="fill-content-tertiary text-[10px]">
              {tick}
            </text>
          </g>
        ))}
        {points.map((point, index) =>
          labelled(index, points.length, every) ? (
            <text key={point.label} x={x(index)} y={height - 6} textAnchor="middle" className="fill-content-tertiary text-[10px]">
              {point.label}
            </text>
          ) : null,
        )}
        {segments.map((path) => (
          <path key={path} d={path} fill="none" className="stroke-primary" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {lone.map(({ point, index }) => (
          <circle key={point.label} cx={x(index)} cy={y(point.value!)} r={4} className="fill-primary stroke-surface" strokeWidth={2} />
        ))}
        {hover !== null && shown?.value != null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={pad.top + innerH} className="stroke-content-tertiary" strokeWidth={1} />
            <circle cx={x(hover)} cy={y(shown.value)} r={5} className="fill-primary stroke-surface" strokeWidth={2} />
          </>
        )}
        {/* Hit targets wider than the marks. */}
        {points.map((point, index) => (
          <rect
            key={`hit-${point.label}`}
            x={x(index) - innerW / Math.max(1, points.length - 1) / 2}
            y={pad.top}
            width={innerW / Math.max(1, points.length - 1)}
            height={innerH}
            fill="transparent"
            onMouseEnter={() => setHover(index)}
          />
        ))}
      </svg>
      {shown && hover !== null && (
        <Tip left={(x(hover) / W) * 100} title={shown.label} value={shown.value === null ? '—' : `${shown.value}${unit}`} sub={shown.sub} />
      )}
    </div>
  );
}

/** How many, day by day: one bar a day, rounded at the top. */
export function CountBars({ points, height = 150, tone = 'primary' }: { points: Point[]; height?: number; tone?: 'primary' | 'warning' }) {
  const [hover, setHover] = useState<number | null>(null);
  const [box, W] = useWidth();
  const pad = { top: 10, bottom: 22, left: 26, right: 6 };
  const innerW = W - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(1, ...points.map((point) => point.value ?? 0));
  const slot = innerW / Math.max(1, points.length);
  const bar = Math.max(3, slot - 2);
  const every = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(W / 70))));
  const shown = hover !== null ? points[hover] : null;
  const top = Math.ceil(max);

  return (
    <div ref={box} className="relative" dir="ltr">
      <svg width={W} height={height} className="block" onMouseLeave={() => setHover(null)} role="img">
        {[0, top].map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={W - pad.right} y1={pad.top + innerH - (tick / max) * innerH} y2={pad.top + innerH - (tick / max) * innerH} className="stroke-border-subtle" strokeWidth={1} />
            <text x={pad.left - 6} y={pad.top + innerH - (tick / max) * innerH + 3} textAnchor="end" className="fill-content-tertiary text-[10px]">
              {tick}
            </text>
          </g>
        ))}
        {points.map((point, index) => {
          const value = point.value ?? 0;
          const h = (value / max) * innerH;
          const left = pad.left + index * slot + (slot - bar) / 2;
          const r = Math.min(4, bar / 2, h);
          const base = pad.top + innerH;
          return (
            <g key={point.label} onMouseEnter={() => setHover(index)}>
              <rect x={pad.left + index * slot} y={pad.top} width={slot} height={innerH} fill="transparent" />
              {h > 0 && (
                <path
                  d={`M${left},${base} L${left},${base - h + r} Q${left},${base - h} ${left + r},${base - h} L${left + bar - r},${base - h} Q${left + bar},${base - h} ${left + bar},${base - h + r} L${left + bar},${base} Z`}
                  className={cn(tone === 'warning' ? 'fill-warning' : 'fill-primary', hover !== null && hover !== index && 'opacity-50')}
                />
              )}
              {labelled(index, points.length, every) && (
                <text x={pad.left + index * slot + slot / 2} y={height - 6} textAnchor="middle" className="fill-content-tertiary text-[10px]">
                  {point.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {shown && hover !== null && (
        <Tip left={((pad.left + hover * slot + slot / 2) / W) * 100} title={shown.label} value={String(shown.value ?? 0)} sub={shown.sub} />
      )}
    </div>
  );
}

/** Parts of a whole, side by side: one bar a kind, the figure beside it. */
export function KindBars({ items }: { items: { label: string; value: number }[] }) {
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ul className="space-y-2.5">
      {items.map((item) => (
        <li key={item.label} className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-content-secondary">{item.label}</span>
            <span className="font-black tabular-nums">{item.value}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-sunken">
            <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${(item.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A small line for a table row: the days' scores, no axes. */
export function Sparkline({ values, width = 96, height = 26 }: { values: number[]; width?: number; height?: number }) {
  if (values.length === 0) return <span className="text-xs text-content-tertiary">—</span>;
  const x = (index: number) => (values.length === 1 ? width / 2 : (index / (values.length - 1)) * (width - 4) + 2);
  const y = (value: number) => height - 3 - (value / 100) * (height - 6);
  const path = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join('');
  const last = values[values.length - 1]!;
  return (
    <svg width={width} height={height} style={{ direction: 'ltr' }} aria-hidden>
      {values.length > 1 && <path d={path} fill="none" className="stroke-primary" strokeWidth={1.5} strokeLinejoin="round" />}
      <circle cx={x(values.length - 1)} cy={y(last)} r={2.5} className="fill-primary" />
    </svg>
  );
}

function Tip({ left, title, value, sub }: { left: number; title: string; value: string; sub?: string }) {
  return (
    <div
      className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg bg-surface px-2.5 py-1.5 text-xs shadow-[var(--shadow-md)] ring-1 ring-border-subtle"
      style={{ left: `${Math.min(88, Math.max(12, left))}%` }}
    >
      <div className="text-content-tertiary">{title}</div>
      <div className="font-black tabular-nums">{value}</div>
      {sub && <div className="text-content-secondary">{sub}</div>}
    </div>
  );
}
