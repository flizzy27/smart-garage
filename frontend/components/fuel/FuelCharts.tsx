"use client";

import { useLocale } from "next-intl";
import type { FuelChartPoint } from "@/lib/fuel/analytics";
import { formatCurrency } from "@/lib/regional/format";

function useChartText() {
  const locale = useLocale();
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  return {
    value: (value: number, currency?: string) =>
      currency ? formatCurrency(value * 100, currency, locale) : number.format(value),
    /** Labels are days or months such as 2026-06-06 or 2026-06. */
    label: (label: string) => {
      if (!/^\d{4}-\d{2}(-\d{2})?$/.test(label)) return label;
      const day = label.length > 7;
      return new Intl.DateTimeFormat(locale, {
        timeZone: "UTC",
        year: "numeric",
        month: day ? "2-digit" : "short",
        day: day ? "2-digit" : undefined,
      }).format(new Date(label));
    },
  };
}

type LineChartProps = {
  data: FuelChartPoint[];
  /** Set when the values are amounts of money. */
  currency?: string;
  unit?: string;
  height?: number;
  color?: string;
};

export function FuelLineChart({
  data,
  currency,
  unit = "",
  height = 140,
  color = "var(--accent)",
}: LineChartProps) {
  const text = useChartText();
  if (data.length < 2) return null;

  const width = 100;
  const padX = 4;
  const padY = 8;
  const values = data.map((d) => d.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;

  const points = data
    .map((d, i) => {
      const x = padX + (i / (data.length - 1)) * (width - padX * 2);
      const y = height - padY - ((d.value - min) / range) * (height - padY * 2);
      return `${x},${y}`;
    })
    .join(" ");

  const last = data[data.length - 1];

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full text-accent"
        style={{ height }}
        preserveAspectRatio="none"
        role="img"
        aria-hidden
      >
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          points={points}
        />
        {data.map((d, i) => {
          const x = padX + (i / (data.length - 1)) * (width - padX * 2);
          const y = height - padY - ((d.value - min) / range) * (height - padY * 2);
          return (
            // A dot that stays round although the drawing is stretched.
            <path
              key={d.date}
              d={`M${x} ${y}h0.001`}
              stroke={color}
              strokeWidth="6"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{text.label(data[0].label)}</span>
        <span className="font-medium tabular-nums text-foreground">
          {text.value(last.value, currency)}
          {unit}
        </span>
        <span>{text.label(last.label)}</span>
      </div>
    </div>
  );
}

type BarChartProps = {
  data: FuelChartPoint[];
  /** Set when the values are amounts of money. */
  currency?: string;
  unit?: string;
  height?: number;
  color?: string;
};

export function FuelBarChart({
  data,
  currency,
  unit = "",
  height = 140,
  color = "var(--accent)",
}: BarChartProps) {
  const text = useChartText();
  if (data.length === 0) return null;

  const width = 100;
  const padX = 6;
  const padY = 10;
  const barGap = 2;
  const max = Math.max(...data.map((d) => d.value), 0.01);
  const barWidth = (width - padX * 2 - barGap * (data.length - 1)) / data.length;

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        preserveAspectRatio="none"
        role="img"
        aria-hidden
      >
        {data.map((d, i) => {
          const barHeight = ((d.value / max) * (height - padY * 2));
          const x = padX + i * (barWidth + barGap);
          const y = height - padY - barHeight;
          return (
            <rect
              key={d.date}
              x={x}
              y={y}
              width={barWidth}
              height={barHeight}
              rx="0.4"
              ry="3"
              fill={color}
              opacity={0.85}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{text.label(data[0].label)}</span>
        <span className="font-medium tabular-nums text-foreground">
          {text.value(data[data.length - 1].value, currency)}
          {unit}
        </span>
        <span>{text.label(data[data.length - 1].label)}</span>
      </div>
    </div>
  );
}
