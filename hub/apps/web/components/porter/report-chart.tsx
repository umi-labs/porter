"use client";
import { useSyncExternalStore } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { fmtNum, fmtShort } from "@/lib/format";
import { kindLabel } from "@/lib/issue-kinds";
import type { ChartData, Tone } from "@/lib/report-table";

const COLOR: Record<Tone, string> = {
  main: "var(--primary)",
  ok: "var(--ok)",
  muted: "color-mix(in oklch, var(--muted-foreground) 65%, var(--card))",
  faint: "color-mix(in oklch, var(--muted-foreground) 30%, var(--card))",
  warn: "var(--warn-fill)",
  err: "var(--err)",
};
const compact = new Intl.NumberFormat("en-GB", { notation: "compact" });
const tick = (n: number) => (n >= 10_000 ? compact.format(n) : fmtNum(n));
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const when = (s: string) => (Number.isNaN(Date.parse(s)) ? s : fmtShort(new Date(s)));

const never = () => () => {};

/** Counts as bars (ranked, one per thing) or columns (one per run). The table beside it holds every value. */
export function ReportChart({ data }: { data: ChartData }) {
  const { series, kind, more } = data;
  // Browser only: recharts measures text and its box, so what the server draws needn't match (hydration errors).
  const mounted = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const bars = kind === "bars";
  // Issue kinds arrive as codes; type names stay exactly as the source has them.
  const name = (s: string) => (bars ? (data.title === "Issues by kind" ? kindLabel(s) : s) : when(s));
  const rows = data.rows.map((r) => ({
    label: r.label,
    ...Object.fromEntries(series.map((s, i) => [s.key, r.values[i]])),
  }));
  const config: ChartConfig = Object.fromEntries(
    series.map((s) => [s.key, { label: s.label, color: COLOR[s.tone] }]),
  );
  const one = series.length === 1;
  const height = (bars ? rows.length * 28 : 200) + 28 + (one ? 0 : 32);
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2 border-t px-4 py-4">
      <figcaption className="text-xs font-medium text-muted-foreground">
        {data.title}
        {more > 0 && ` · ${bars ? "top" : "last"} ${rows.length} of ${rows.length + more}`}
      </figcaption>
      {!mounted ? (
        <div style={{ height }} />
      ) : (
        <ChartContainer config={config} className="aspect-auto w-full max-w-5xl" style={{ height }}>
          <BarChart
            data={rows}
            layout={bars ? "vertical" : "horizontal"}
            margin={{ top: 4, right: bars ? 56 : 8, bottom: 0, left: 0 }}
            accessibilityLayer
          >
            <CartesianGrid horizontal={!bars} vertical={bars} />
            {bars ? (
              <>
                <YAxis
                  type="category"
                  dataKey="label"
                  width={150}
                  interval={0}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(s) => short(name(s), 22)}
                />
                <XAxis
                  type="number"
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                  tickFormatter={tick}
                />
              </>
            ) : (
              <>
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  minTickGap={16}
                  tickFormatter={when}
                />
                <YAxis
                  width={44}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                  tickFormatter={tick}
                />
              </>
            )}
            <ChartTooltip
              content={
                <ChartTooltipContent
                  className="max-w-80"
                  labelFormatter={(_, p) => name(String(p[0]?.payload?.label))}
                />
              }
            />
            {!one && (
              <ChartLegend content={<ChartLegendContent className="flex-wrap justify-start gap-y-1" />} />
            )}
            {series.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId="a"
                fill={`var(--color-${s.key})`}
                stroke="var(--card)"
                strokeWidth={one ? 0 : 1}
                maxBarSize={bars ? 14 : 24}
                radius={one ? (bars ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0}
                isAnimationActive={false}
              >
                {one && bars && (
                  <LabelList
                    position="right"
                    className="fill-foreground tabular-nums"
                    formatter={(v) => (typeof v === "number" ? fmtNum(v) : v)}
                  />
                )}
              </Bar>
            ))}
          </BarChart>
        </ChartContainer>
      )}
    </figure>
  );
}
