import React from 'react';
import type { ChartDataSpec } from '../../types/infinity';

interface SimpleChartProps {
  chart: ChartDataSpec;
}

export const SimpleChart: React.FC<SimpleChartProps> = ({ chart }) => {
  if (!chart.labels.length || !chart.values.length) return null;

  const maxVal = Math.max(...chart.values.map((v) => Math.abs(v)), 1);
  const height = 168;
  const barGap = 10;
  const width = Math.max(460, chart.labels.length * 48);
  const barWidth = Math.max(18, Math.floor((width - 40) / chart.labels.length) - barGap);

  return (
    <div className="mt-3 rounded-md border border-[#25344A] bg-[#071426] p-4">
      <div className="mb-3 flex items-center justify-between gap-4">
        <h4 className="text-xs font-semibold text-[#F4F6FA]">{chart.title}</h4>
        <span className="text-xs text-[#A6B2C5] tabular-nums">
          {chart.values.length} data points{chart.unit ? ` · ${chart.unit}` : ''}
        </span>
      </div>
      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height + 34}`}
          className="h-48 w-full min-w-[420px]"
          role="img"
          aria-label={chart.title}
        >
          <line x1="20" y1={height} x2={width - 12} y2={height} stroke="#25344A" strokeWidth="1" />
          {chart.values.map((val, idx) => {
            const normalized = Math.max(0, Math.abs(val) / maxVal);
            const barH = Math.max(4, Math.round(normalized * (height - 28)));
            const x = 24 + idx * (barWidth + barGap);
            const y = height - barH;
            return (
              <g key={`${chart.labels[idx]}-${idx}`}>
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={barH}
                  rx="2"
                  fill="#397BFF"
                  opacity="0.88"
                />
                <text
                  x={x + barWidth / 2}
                  y={y - 6}
                  textAnchor="middle"
                  fill="#A6B2C5"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {Number.isInteger(val) ? val : val.toFixed(1)}
                </text>
                <text
                  x={x + barWidth / 2}
                  y={height + 16}
                  textAnchor="middle"
                  fill="#A6B2C5"
                  fontSize="10"
                >
                  {chart.labels[idx].slice(0, 9)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
