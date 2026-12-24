export const AXE_WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const IMPACT_RANK = {
  critical: 4,
  serious: 3,
  moderate: 2,
  minor: 1,
  unknown: 0
};

function normalizeImpact(impact) {
  const key = typeof impact === "string" ? impact.toLowerCase() : "unknown";
  return key in IMPACT_RANK ? key : "unknown";
}

function higherImpact(a, b) {
  return IMPACT_RANK[normalizeImpact(a)] >= IMPACT_RANK[normalizeImpact(b)]
    ? normalizeImpact(a)
    : normalizeImpact(b);
}

/**
 * Aggregates per-page axe-core violation arrays into sorted summary rows.
 * @param {Array<{ page: string, violations: Array<{ id: string, impact?: string | null, nodes?: unknown[] }> }>} pageResults
 * @returns {Array<{ id: string, impact: string, count: number, pages: string[] }>}
 */
export function aggregateAxeResults(pageResults) {
  const byId = new Map();

  for (const entry of pageResults ?? []) {
    const page = String(entry?.page ?? "");
    const violations = Array.isArray(entry?.violations) ? entry.violations : [];
    for (const v of violations) {
      if (!v || typeof v.id !== "string" || !v.id) continue;
      const nodeCount = Array.isArray(v.nodes) && v.nodes.length > 0 ? v.nodes.length : 1;
      const existing = byId.get(v.id);
      if (!existing) {
        byId.set(v.id, {
          id: v.id,
          impact: normalizeImpact(v.impact),
          count: nodeCount,
          pages: new Set(page ? [page] : [])
        });
      } else {
        existing.impact = higherImpact(existing.impact, v.impact);
        existing.count += nodeCount;
        if (page) existing.pages.add(page);
      }
    }
  }

  return [...byId.values()]
    .map((row) => ({
      id: row.id,
      impact: row.impact,
      count: row.count,
      pages: [...row.pages].sort((a, b) => a.localeCompare(b))
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      const impDiff = IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact];
      if (impDiff !== 0) return impDiff;
      return a.id.localeCompare(b.id);
    });
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Formats aggregated axe summary rows as CSV: `id,impact,count,pages`.
 * @param {Array<{ id: string, impact: string, count: number, pages: string[] }>} rows
 * @returns {string}
 */
export function formatAxeSummaryCsv(rows) {
  const lines = ["id,impact,count,pages"];
  for (const row of rows ?? []) {
    lines.push([
      escapeCsvCell(row.id),
      escapeCsvCell(row.impact),
      String(row.count),
      escapeCsvCell((row.pages ?? []).join("; "))
    ].join(","));
  }
  return lines.join("\n") + "\n";
}

function parseCsvLine(line) {
  const cells = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

/**
 * Parses `axe-summary.csv` text back into summary rows.
 * @param {string} csvText
 * @returns {Array<{ id: string, impact: string, count: number, pages: string[] }>}
 */
export function parseAxeSummaryCsv(csvText) {
  const lines = String(csvText ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) return [];

  const rows = [];
  for (const line of lines.slice(1)) {
    const [id = "", impact = "unknown", rawCount = "0", rawPages = ""] = parseCsvLine(line);
    if (!id) continue;
    rows.push({
      id,
      impact: normalizeImpact(impact),
      count: Number(rawCount) || 0,
      pages: rawPages ? rawPages.split("; ").map((p) => p.trim()).filter(Boolean) : []
    });
  }
  return rows;
}

/**
 * Returns top N violations from an aggregated summary.
 * @param {Array<{ id: string, impact: string, count: number, pages: string[] }>} rows
 * @param {number} [limit]
 */
export function topAxeViolations(rows, limit = 10) {
  return (rows ?? []).slice(0, limit);
}

/**
 * Computes per-violation count deltas between two axe summaries.
 * @param {Array<{ id: string, impact: string, count: number }>} beforeRows
 * @param {Array<{ id: string, impact: string, count: number }>} afterRows
 */
export function diffAxeSummaries(beforeRows, afterRows) {
  const beforeMap = new Map((beforeRows ?? []).map((r) => [r.id, r]));
  const afterMap = new Map((afterRows ?? []).map((r) => [r.id, r]));
  const ids = new Set([...beforeMap.keys(), ...afterMap.keys()]);

  const items = [];
  let beforeTotal = 0;
  let afterTotal = 0;

  for (const id of ids) {
    const b = beforeMap.get(id);
    const a = afterMap.get(id);
    const beforeCount = b?.count ?? 0;
    const afterCount = a?.count ?? 0;
    beforeTotal += beforeCount;
    afterTotal += afterCount;
    items.push({
      id,
      impact: a?.impact ?? b?.impact ?? "unknown",
      beforeCount,
      afterCount,
      delta: afterCount - beforeCount
    });
  }

  items.sort((x, y) => {
    const diff = Math.abs(y.delta) - Math.abs(x.delta);
    if (diff !== 0) return diff;
    return x.id.localeCompare(y.id);
  });

  return {
    beforeTotal,
    afterTotal,
    deltaTotal: afterTotal - beforeTotal,
    items
  };
}
