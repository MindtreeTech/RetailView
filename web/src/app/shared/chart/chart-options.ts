import type { EChartsCoreOption } from 'echarts/core';

export const CHART_COLORS = {
  primary: '#d9692b', // this year (orange, as in the mock-up)
  comparison: '#6b7280', // last year (grey, dashed)
  secondary: '#2f6f9f',
  axis: '#9aa3ad',
  grid: '#eef0f3',
};

export interface SeriesSpec {
  name: string;
  data: (number | null)[];
  color: string;
  dashed?: boolean;
  type?: 'line' | 'bar';
}

/**
 * Line/bar chart with a category x-axis. The `aria` option makes ECharts generate
 * an accessible description; each chart also has a data table alternative in the page.
 */
export function categoryChart(
  categories: string[],
  series: SeriesSpec[],
  valueFormatter: (v: number) => string,
  opts: { yMin?: number; yMax?: number } = {},
): EChartsCoreOption {
  return {
    aria: { enabled: true },
    animation: false,
    grid: { left: 8, right: 12, top: 16, bottom: 40, containLabel: true },
    tooltip: {
      trigger: 'axis',
      valueFormatter: (v: unknown) => (typeof v === 'number' ? valueFormatter(v) : '—'),
    },
    legend: { bottom: 0, left: 0, icon: 'rect', itemWidth: 10, itemHeight: 10, textStyle: { color: '#4a5562' } },
    xAxis: {
      type: 'category',
      data: categories,
      boundaryGap: series.some((s) => s.type === 'bar'),
      axisLine: { lineStyle: { color: CHART_COLORS.grid } },
      axisTick: { show: false },
      axisLabel: { color: CHART_COLORS.axis, fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      min: opts.yMin,
      max: opts.yMax,
      splitNumber: 3,
      axisLabel: { color: CHART_COLORS.axis, fontSize: 11, formatter: (v: number) => valueFormatter(v) },
      splitLine: { lineStyle: { color: CHART_COLORS.grid } },
    },
    series: series.map((s) => ({
      name: s.name,
      type: s.type ?? 'line',
      data: s.data,
      showSymbol: false,
      smooth: false,
      connectNulls: true,
      itemStyle: { color: s.color },
      lineStyle: { color: s.color, width: 2, type: s.dashed ? 'dashed' : 'solid' },
      barMaxWidth: 24,
    })),
  };
}
