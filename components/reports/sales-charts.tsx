"use client";

import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ChartConfig, ChartContainer } from "@/components/ui/chart";
import type {
  CategorySummaryRow,
  PaymentSummaryRow,
  RevenueTrendPoint,
} from "@/lib/sales-report";

interface SalesChartsProps {
  categoryRows: CategorySummaryRow[];
  paymentRows: PaymentSummaryRow[];
  trendSeries: RevenueTrendPoint[];
  totalRevenue: number;
  netRevenue: number;
  totalRefunded: number;
  totalOrders: number;
  dateFilter: string;
}

function formatGhsShort(value: number): string {
  const num = Number(value) || 0;
  if (Math.abs(num) >= 1000) {
    return `₵${(num / 1000).toFixed(num % 1000 === 0 ? 0 : 1)}k`;
  }
  return `₵${num.toFixed(0)}`;
}

function formatGhs(value: number): string {
  return `₵${(Number(value) || 0).toFixed(2)}`;
}

export default function SalesCharts({
  categoryRows,
  paymentRows,
  trendSeries,
  totalRevenue,
  netRevenue,
  totalRefunded,
  totalOrders,
  dateFilter,
}: SalesChartsProps) {
  const categoryConfig = useMemo<ChartConfig>(() => {
    const cfg: ChartConfig = {
      revenue: {
        label: "Revenue",
        color: "hsl(var(--chart-1))",
      },
    };
    for (const row of categoryRows) {
      cfg[row.categoryKey] = {
        label: row.label,
        color: row.color,
      };
    }
    return cfg;
  }, [categoryRows]);

  const paymentConfig = useMemo<ChartConfig>(() => {
    const cfg: ChartConfig = {};
    for (const row of paymentRows) {
      cfg[row.methodKey] = {
        label: row.label,
        color: row.color,
      };
    }
    return cfg;
  }, [paymentRows]);

  const timelineConfig = useMemo<ChartConfig>(
    () => ({
      revenue: {
        label: "Revenue",
        color: "hsl(var(--chart-1))",
      },
    }),
    [],
  );

  const peakTrendPoint = useMemo(() => {
    return trendSeries.reduce<RevenueTrendPoint | null>((best, curr) => {
      if (!best || curr.revenue > best.revenue) return curr;
      return best;
    }, null);
  }, [trendSeries]);

  if (totalOrders === 0 && totalRefunded === 0) {
    return (
      <Card className="mb-6 rounded-3xl border border-orange-200 bg-white/75 dark:border-orange-700 dark:bg-gray-800/75 shadow-lg">
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          No completed sales or settlement activity matched the current filters.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mb-6 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {/* 1. Revenue by Category */}
      <Card className="col-span-1 flex flex-col justify-between rounded-3xl border border-orange-200 bg-white/75 shadow-xl backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle className="text-lg font-bold text-orange-900 dark:text-orange-100">
                Revenue by Category
              </CardTitle>
              <CardDescription className="text-xs">
                Department &amp; menu attribution from canonical sales
              </CardDescription>
            </div>
            <span className="shrink-0 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-xs font-semibold text-orange-700 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-200">
              {categoryRows.length} {categoryRows.length === 1 ? "category" : "categories"}
            </span>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col justify-between gap-4">
          <ChartContainer config={categoryConfig} className="h-[220px] w-full">
            <BarChart
              data={categoryRows}
              margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="hsl(var(--border))"
                strokeDasharray="3 3"
              />
              <XAxis
                dataKey="shortLabel"
                tickLine={false}
                tickMargin={8}
                axisLine={false}
                interval={0}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 12 }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={54}
                tickFormatter={formatGhsShort}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              />
              <Tooltip
                cursor={{ fill: "hsl(var(--muted) / 0.35)" }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0]?.payload as CategorySummaryRow | undefined;
                  if (!row) return null;
                  return (
                    <div className="rounded-xl border border-orange-200 bg-white/95 px-3 py-2 text-xs shadow-lg dark:border-orange-700 dark:bg-gray-900/95">
                      <p className="font-semibold text-gray-900 dark:text-gray-100">
                        {row.label}
                      </p>
                      <p className="mt-0.5 font-mono font-bold text-orange-600 dark:text-orange-300">
                        {formatGhs(row.revenue)} ({row.sharePercent.toFixed(1)}%)
                      </p>
                      <p className="text-muted-foreground">
                        {row.count} {row.count === 1 ? "unit / txn" : "units / txns"}
                      </p>
                    </div>
                  );
                }}
              />
              <Bar dataKey="revenue" maxBarSize={56} radius={[8, 8, 2, 2]}>
                {categoryRows.map((entry) => (
                  <Cell key={entry.categoryKey} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>

          <div className="space-y-1.5 border-t border-orange-100 pt-3 dark:border-orange-800/60">
            {categoryRows.slice(0, 4).map((row) => (
              <div
                key={row.categoryKey}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: row.color }}
                  />
                  <span className="truncate font-medium text-gray-800 dark:text-gray-200">
                    {row.label}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    ({row.count})
                  </span>
                </div>
                <div className="shrink-0 font-mono font-semibold text-orange-700 dark:text-orange-300">
                  {formatGhs(row.revenue)} · {row.sharePercent.toFixed(0)}%
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 2. Payment Methods */}
      <Card className="col-span-1 flex flex-col justify-between rounded-3xl border border-orange-200 bg-white/75 shadow-xl backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle className="text-lg font-bold text-orange-900 dark:text-orange-100">
                Payment Methods
              </CardTitle>
              <CardDescription className="text-xs">
                Recognized tender mix &amp; settlement share
              </CardDescription>
            </div>
            <span className="shrink-0 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-xs font-semibold text-orange-700 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-200">
              {totalOrders} {totalOrders === 1 ? "payment" : "payments"}
            </span>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col justify-between gap-4">
          <div className="relative flex items-center justify-center">
            <ChartContainer config={paymentConfig} className="h-[220px] w-full">
              <PieChart>
                <Pie
                  data={paymentRows}
                  dataKey="revenue"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={82}
                  paddingAngle={paymentRows.length > 1 ? 4 : 0}
                  stroke="transparent"
                >
                  {paymentRows.map((entry) => (
                    <Cell key={entry.methodKey} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0]?.payload as PaymentSummaryRow | undefined;
                    if (!row) return null;
                    return (
                      <div className="rounded-xl border border-orange-200 bg-white/95 px-3 py-2 text-xs shadow-lg dark:border-orange-700 dark:bg-gray-900/95">
                        <p className="font-semibold text-gray-900 dark:text-gray-100">
                          {row.label}
                        </p>
                        <p className="mt-0.5 font-mono font-bold text-orange-600 dark:text-orange-300">
                          {formatGhs(row.revenue)} ({row.sharePercent.toFixed(1)}%)
                        </p>
                        <p className="text-muted-foreground">
                          {row.count} {row.count === 1 ? "transaction" : "transactions"}
                        </p>
                      </div>
                    );
                  }}
                />
              </PieChart>
            </ChartContainer>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Gross Tender
              </span>
              <span className="font-mono text-base font-bold text-orange-800 dark:text-orange-100">
                {formatGhs(totalRevenue)}
              </span>
            </div>
          </div>

          <div className="space-y-1.5 border-t border-orange-100 pt-3 dark:border-orange-800/60">
            {paymentRows.map((row) => (
              <div
                key={row.methodKey}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: row.color }}
                  />
                  <span className="truncate font-medium text-gray-800 dark:text-gray-200">
                    {row.label}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    ({row.count})
                  </span>
                </div>
                <div className="shrink-0 font-mono font-semibold text-orange-700 dark:text-orange-300">
                  {formatGhs(row.revenue)} · {row.sharePercent.toFixed(0)}%
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 3. Revenue Trend */}
      <Card className="col-span-1 flex flex-col justify-between rounded-3xl border border-orange-200 bg-white/75 shadow-xl backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75 md:col-span-2 lg:col-span-1">
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle className="text-lg font-bold text-orange-900 dark:text-orange-100">
                Revenue Trend
              </CardTitle>
              <CardDescription className="text-xs">
                {dateFilter === "today"
                  ? "Hourly revenue progression (Africa/Accra)"
                  : "Daily recognized revenue (Africa/Accra)"}
              </CardDescription>
            </div>
            {peakTrendPoint && (
              <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                Peak {peakTrendPoint.label}
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col justify-between gap-4">
          <ChartContainer config={timelineConfig} className="h-[220px] w-full">
            <AreaChart
              data={trendSeries}
              margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
            >
              <defs>
                <linearGradient id="salesTrendGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="hsl(var(--chart-1))" stopOpacity={0.45} />
                  <stop offset="95%" stopColor="hsl(var(--chart-1))" stopOpacity={0.04} />
                </linearGradient>
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="hsl(var(--border))"
                strokeDasharray="3 3"
              />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={16}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={54}
                tickFormatter={formatGhsShort}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const point = payload[0]?.payload as RevenueTrendPoint | undefined;
                  if (!point) return null;
                  return (
                    <div className="rounded-xl border border-orange-200 bg-white/95 px-3 py-2 text-xs shadow-lg dark:border-orange-700 dark:bg-gray-900/95">
                      <p className="font-semibold text-gray-900 dark:text-gray-100">
                        {point.label} (Africa/Accra)
                      </p>
                      <p className="mt-0.5 font-mono font-bold text-orange-600 dark:text-orange-300">
                        {formatGhs(point.revenue)}
                      </p>
                      <p className="text-muted-foreground">
                        {point.orders} {point.orders === 1 ? "order" : "orders"}
                      </p>
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke="hsl(var(--chart-1))"
                strokeWidth={2.5}
                fill="url(#salesTrendGradient)"
                dot={{ r: 3, fill: "hsl(var(--chart-1))", strokeWidth: 0 }}
                activeDot={{ r: 5, fill: "hsl(var(--chart-1))" }}
              />
            </AreaChart>
          </ChartContainer>

          <div className="grid grid-cols-2 gap-2 border-t border-orange-100 pt-3 text-xs dark:border-orange-800/60">
            <div className="rounded-xl bg-orange-50/70 px-3 py-2 dark:bg-gray-900/40">
              <div className="text-[11px] text-muted-foreground">Peak Window</div>
              <div className="font-mono font-semibold text-orange-800 dark:text-orange-200">
                {peakTrendPoint
                  ? `${peakTrendPoint.label} · ${formatGhs(peakTrendPoint.revenue)}`
                  : "—"}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50/70 px-3 py-2 dark:bg-gray-900/40">
              <div className="text-[11px] text-muted-foreground">Net After Refunds</div>
              <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                {formatGhs(netRevenue)}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
