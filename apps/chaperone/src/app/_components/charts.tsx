"use client";

import { useState } from "react";

import { DECISION_COLORS, type DecisionKey, ms, timeOfDay } from "./format";

type Bucket = { t: number } & Record<DecisionKey, number> & {
    p50: number;
    p95: number;
    upstreamP50: number;
  };

const W = 640;
const H = 180;
const PAD = { l: 36, r: 8, t: 8, b: 22 };

function axisTicks(max: number) {
  if (max <= 0) return [0];
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const nice = max / step > 5 ? step * 2 : max / step > 2 ? step : step / 2;
  const ticks = [];
  for (let v = 0; v <= max; v += nice) ticks.push(v);
  return ticks;
}

function Frame({
  max,
  series,
  format,
  children,
}: {
  max: number;
  series: Bucket[];
  format: (n: number) => string;
  children: React.ReactNode;
}) {
  const ticks = axisTicks(max);
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / (max || 1));
  const labelEvery = Math.max(1, Math.ceil(series.length / 6));
  const bw = (W - PAD.l - PAD.r) / Math.max(series.length, 1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img">
      {ticks.map((v) => (
        <g key={v}>
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={y(v)}
            y2={y(v)}
            stroke="#e7e5e4"
            strokeWidth={0.5}
          />
          <text
            x={PAD.l - 4}
            y={y(v)}
            textAnchor="end"
            dominantBaseline="central"
            className="fill-stone-400 text-[10px]"
          >
            {format(v)}
          </text>
        </g>
      ))}
      {series.map((b, i) =>
        i % labelEvery === 0 ? (
          <text
            key={b.t}
            x={PAD.l + i * bw + bw / 2}
            y={H - 6}
            textAnchor="middle"
            className="fill-stone-400 text-[10px]"
          >
            {timeOfDay(b.t).slice(0, 5)}
          </text>
        ) : null,
      )}
      {children}
    </svg>
  );
}

const KEYS: DecisionKey[] = ["allowed", "modified", "denied", "error"];

/** Requests per bucket, stacked by Chaperone's decision. */
export function DecisionBars({ series }: { series: Bucket[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = series.map((b) => KEYS.reduce((n, k) => n + b[k], 0));
  const max = Math.max(4, ...totals);
  const bw = (W - PAD.l - PAD.r) / Math.max(series.length, 1);
  const y = (v: number) => (H - PAD.t - PAD.b) * (v / max);
  const hovered = hover !== null ? series[hover] : null;
  return (
    <div className="relative">
      <Frame max={max} series={series} format={(n) => String(n)}>
        {series.map((b, i) => {
          let acc = 0;
          return (
            <g
              key={b.t}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            >
              <rect
                x={PAD.l + i * bw}
                y={PAD.t}
                width={bw}
                height={H - PAD.t - PAD.b}
                fill="transparent"
              />
              {KEYS.map((k) => {
                if (!b[k]) return null;
                const h = y(b[k]);
                acc += h;
                return (
                  <rect
                    key={k}
                    x={PAD.l + i * bw + bw * 0.15}
                    y={H - PAD.b - acc}
                    width={bw * 0.7}
                    height={Math.max(h - 1, 1)}
                    rx={1.5}
                    fill={DECISION_COLORS[k]}
                    opacity={hover === null || hover === i ? 0.9 : 0.4}
                  />
                );
              })}
            </g>
          );
        })}
      </Frame>
      {hovered && (
        <div className="pointer-events-none absolute top-1 right-2 rounded-md bg-white/95 px-2 py-1 text-xs shadow ring-1 ring-stone-200">
          <div className="font-medium">{timeOfDay(hovered.t)}</div>
          {KEYS.map((k) => (
            <div key={k} className="flex justify-between gap-3">
              <span style={{ color: DECISION_COLORS[k] }}>{k}</span>
              <span>{hovered[k]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const LINES = [
  { key: "p95", label: "Chaperone p95", color: "#0f766e" },
  { key: "p50", label: "Chaperone p50", color: "#5eead4" },
  { key: "upstreamP50", label: "Google p50", color: "#a8a29e" },
] as const;

/** Time Chaperone added, against time spent waiting on Google. */
export function LatencyLines({ series }: { series: Bucket[] }) {
  const max = Math.max(
    20,
    ...series.flatMap((b) => LINES.map((l) => b[l.key])),
  );
  const bw = (W - PAD.l - PAD.r) / Math.max(series.length, 1);
  const x = (i: number) => PAD.l + i * bw + bw / 2;
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / max);
  return (
    <div>
      <Frame max={max} series={series} format={ms}>
        {LINES.map((l) => {
          const pts = series
            .map((b, i) => (b[l.key] > 0 ? `${x(i)},${y(b[l.key])}` : null))
            .filter(Boolean);
          return (
            <polyline
              key={l.key}
              points={pts.join(" ")}
              fill="none"
              stroke={l.color}
              strokeWidth={l.key === "upstreamP50" ? 1.25 : 2}
              strokeDasharray={l.key === "upstreamP50" ? "4 3" : undefined}
              strokeLinejoin="round"
            />
          );
        })}
      </Frame>
      <div className="mt-1 flex gap-4 text-xs text-stone-500">
        {LINES.map((l) => (
          <span key={l.key} className="flex items-center gap-1.5">
            <span
              className="inline-block h-0.5 w-3"
              style={{ background: l.color }}
            />
            {l.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A horizontal bar per row, split by decision. */
export function SplitBar({
  row,
  max,
}: {
  row: Record<DecisionKey, number> & { total: number };
  max: number;
}) {
  return (
    <div
      className="flex h-2 w-full overflow-hidden rounded-full bg-stone-100"
      style={{ width: `${Math.max(4, (row.total / max) * 100)}%` }}
    >
      {KEYS.map((k) =>
        row[k] ? (
          <div
            key={k}
            style={{
              width: `${(row[k] / row.total) * 100}%`,
              background: DECISION_COLORS[k],
            }}
          />
        ) : null,
      )}
    </div>
  );
}
