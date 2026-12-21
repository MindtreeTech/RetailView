/**
 * Tree-shaken ECharts build: only the chart types and components RetailView uses.
 * Loaded lazily by ngx-echarts the first time a chart renders.
 */
import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';

echarts.use([LineChart, BarChart, GridComponent, LegendComponent, TooltipComponent, SVGRenderer]);

export default echarts;
