"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/** Categorical slots in fixed order (validated palette; see globals.css --series-N). */
export const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" };

/** Named formats, because server pages can't pass functions to this client component. */
export type ValueFormat = "usd";
const FORMATTERS: Record<ValueFormat, (v: number) => string> = {
  usd: (v) => `$${v.toFixed(2)}`,
};

type TooltipItem = { dataKey?: string | number; name?: string; value?: number | string; color?: string };

/** Recharts injects active/payload/label at runtime when used as `content`. */
function ChartTooltip({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: TooltipItem[];
  label?: string | number;
  format?: ValueFormat;
}) {
  const fmt = format ? FORMATTERS[format] : undefined;
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md">
      <p className="mb-1 font-medium text-foreground">{label}</p>
      {payload.map((p) => (
        <p key={String(p.dataKey)} className="flex items-center gap-1.5 text-muted-foreground">
          <span className="size-2 rounded-sm" style={{ backgroundColor: p.color }} />
          {payload.length > 1 && <span>{p.name}:</span>}
          <span className="font-medium text-foreground tabular-nums">{fmt ? fmt(Number(p.value)) : p.value}</span>
        </p>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ backgroundColor: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Single-series bar chart (magnitude). Vertical columns, or horizontal bars for ranked categories. */
export function SimpleBars({
  data,
  horizontal = false,
  height = 220,
  format,
  name,
}: {
  data: { label: string; value: number }[];
  horizontal?: boolean;
  height?: number;
  format?: ValueFormat;
  name: string;
}) {
  const fmt = format ? FORMATTERS[format] : undefined;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 4, right: 12, bottom: 0, left: horizontal ? 8 : -12 }} barCategoryGap={horizontal ? 6 : "25%"}>
        <CartesianGrid stroke="var(--chart-grid)" vertical={horizontal} horizontal={!horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} allowDecimals={!!format} tickFormatter={fmt} />
            <YAxis type="category" dataKey="label" tick={AXIS} axisLine={false} tickLine={false} width={96} />
          </>
        ) : (
          <>
            <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} minTickGap={8} />
            <YAxis tick={AXIS} axisLine={false} tickLine={false} allowDecimals={!!format} tickFormatter={fmt} />
          </>
        )}
        <Tooltip cursor={{ fill: "var(--accent)", opacity: 0.5 }} content={<ChartTooltip format={format} />} />
        <Bar dataKey="value" name={name} fill={SERIES[0]} radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={horizontal ? 18 : 28} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Stacked columns for a few series (≤ 4), with a 2px surface gap between segments. */
export function StackedBars({
  data,
  series,
  height = 240,
}: {
  data: Record<string, string | number>[];
  series: { key: string; label: string }[];
  height?: number;
}) {
  return (
    <div className="grid gap-2">
      <Legend items={series.map((s, i) => ({ label: s.label, color: SERIES[i] }))} />
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 4, right: 12, bottom: 0, left: -12 }} barCategoryGap="25%">
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} minTickGap={8} />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip cursor={{ fill: "var(--accent)", opacity: 0.5 }} content={<ChartTooltip />} />
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId="a"
              fill={SERIES[i]}
              stroke="var(--card)"
              strokeWidth={2}
              maxBarSize={28}
              radius={i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
