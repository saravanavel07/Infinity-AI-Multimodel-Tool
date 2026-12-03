import type { UploadedFileRecord } from '../../store.ts';

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function computeCsvAnalytics(csvText: string, filename: string): UploadedFileRecord['csvStats'] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return undefined;
  }

  const headers = parseCsvLine(lines[0]).map((h, idx) => h || `column_${idx + 1}`);
  const rows = lines.slice(1, 2001).map(parseCsvLine);

  const columns: NonNullable<UploadedFileRecord['csvStats']>['columns'] = [];
  let firstLabelColIdx = -1;
  let firstNumericColIdx = -1;

  for (let colIdx = 0; colIdx < headers.length; colIdx++) {
    const rawValues = rows.map((r) => (r[colIdx] ?? '').trim());
    const nonEmpty = rawValues.filter((v) => v !== '');
    const missing = rawValues.length - nonEmpty.length;
    const numericVals = nonEmpty.map((v) => Number(v.replace(/[$,%]/g, ''))).filter((n) => !Number.isNaN(n));

    if (nonEmpty.length > 0 && numericVals.length >= nonEmpty.length * 0.75) {
      if (firstNumericColIdx === -1) firstNumericColIdx = colIdx;
      const sum = numericVals.reduce((a, b) => a + b, 0);
      const min = Math.min(...numericVals);
      const max = Math.max(...numericVals);
      columns.push({
        name: headers[colIdx],
        type: 'numeric',
        min: Number(min.toFixed(3)),
        max: Number(max.toFixed(3)),
        mean: Number((sum / numericVals.length).toFixed(3)),
        missing,
      });
    } else {
      if (firstLabelColIdx === -1) firstLabelColIdx = colIdx;
      const counts = new Map<string, number>();
      for (const val of nonEmpty) {
        counts.set(val, (counts.get(val) || 0) + 1);
      }
      const topValues = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([label, count]) => ({ label, count }));
      columns.push({
        name: headers[colIdx],
        type: 'categorical',
        missing,
        topValues,
      });
    }
  }

  let chartSuggestion: NonNullable<UploadedFileRecord['csvStats']>['chartSuggestion'];
  if (firstNumericColIdx !== -1) {
    const sampleRows = rows.slice(0, 12);
    const labels = sampleRows.map((r, i) =>
      firstLabelColIdx !== -1 && r[firstLabelColIdx] ? r[firstLabelColIdx].slice(0, 18) : `Row ${i + 1}`,
    );
    const values = sampleRows.map((r) => {
      const n = Number((r[firstNumericColIdx] ?? '0').replace(/[$,%]/g, ''));
      return Number.isNaN(n) ? 0 : n;
    });
    chartSuggestion = {
      title: `${headers[firstNumericColIdx]} (${filename})`,
      type: 'bar',
      labels,
      values,
    };
  }

  return {
    rowCount: rows.length,
    columnCount: headers.length,
    columns,
    chartSuggestion,
  };
}

export function formatCsvStatsSummary(stats: NonNullable<UploadedFileRecord['csvStats']>): string {
  const lines = [
    `Dataset Profile: ${stats.rowCount} rows × ${stats.columnCount} columns`,
    ...stats.columns.slice(0, 12).map((col) => {
      if (col.type === 'numeric') {
        return `- ${col.name} (numeric): min=${col.min}, max=${col.max}, mean=${col.mean}, missing=${col.missing}`;
      }
      const top = (col.topValues || []).slice(0, 3).map((v) => `${v.label} (${v.count})`).join(', ');
      return `- ${col.name} (categorical): missing=${col.missing}${top ? `, top=[${top}]` : ''}`;
    }),
  ];
  return lines.join('\n');
}
