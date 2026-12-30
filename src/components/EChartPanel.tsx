import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  ToolboxComponent,
  DataZoomComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import { dataAdapter } from '../api/adapter';
import { useAppStore } from '../store/useAppStore';

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  ToolboxComponent,
  DataZoomComponent,
  CanvasRenderer,
]);

interface EChartPanelProps {
  option: EChartsCoreOption;
  height?: number;
}

export function EChartPanel({ option, height = 270 }: EChartPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instanceRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    // WebView2 bloquea la descarga de saveAsImage: guardar vía Tauri.
    const opt = option as Record<string, any>;
    const feature = opt?.toolbox?.feature;
    if (feature?.saveAsImage) {
      const name = String(feature.saveAsImage.name ?? 'grafico');
      const { saveAsImage: _drop, ...rest } = feature;
      opt.toolbox = { ...opt.toolbox, feature: { ...rest, mySave: {
        show: true, title: 'Guardar imagen',
        icon: 'path://M14 3h-4V1H6v2H2v18h20V7l-8-4zM8 3h4v4H8V3zm12 16H4V5h2v6h12V5h2l2 2v12z',
        onclick: async () => {
          try {
            let bg = '#ffffff';
            for (let el: HTMLElement | null = containerRef.current; el; el = el.parentElement) {
              const c = getComputedStyle(el).backgroundColor;
              if (c && c !== 'transparent' && !c.endsWith(', 0)')) { bg = c; break; }
            }
            const url = chart.getDataURL({ type: 'png', pixelRatio: 3, backgroundColor: bg });
            const bytes = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
            const saved = await dataAdapter.saveWorkerCardPng(`${name}.png`, bytes);
            if (saved) useAppStore.getState().pushBanner({ intent: 'success', title: 'Imagen guardada', body: `${name}.png` });
          } catch (err) {
            useAppStore.getState().pushBanner({ intent: 'error', title: 'No se pudo guardar la imagen', body: err instanceof Error ? err.message : 'Intente nuevamente.' });
          }
        },
      } } };
    }
    chart.setOption(opt as EChartsCoreOption, { notMerge: true });
  }, [option]);

  return <div ref={containerRef} style={{ width: '100%', height: `${height}px` }} />;
}
