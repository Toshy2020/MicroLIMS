import { Box, Stack, Typography } from "@mui/material";
import { usePlotArea, useYAxisScale } from "recharts";
import { useTranslation } from "../../../../i18n";
import { layoutCaptureKey, type ChartKeyModel, type KeyLabelParams, type KeyLineItem } from "./chartKey";
import {
  CAPTURE_FONT_SIZE,
  LINE_STYLES,
  PLOT_LEFT_EDGE_PX,
  lineColorFor,
  type LineStyleId,
  type MarkerKind,
  type SpcPalette
} from "./chartStyles";
import {
  formatLimitLabelLines,
  mergeLimitEntries,
  resolveLimitLabelPositions,
  type RawLimitEntry
} from "./limitLabels";

function octagonPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI / 8 + (i * Math.PI) / 4;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(" ");
}

function trianglePoints(cx: number, cy: number, halfW: number, top: number, bottom: number): string {
  return `${cx},${cy - top} ${cx + halfW},${cy + bottom} ${cx - halfW},${cy + bottom}`;
}

function diamondPoints(cx: number, cy: number, r: number): string {
  return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
}

// Exclamation mark drawn as vector shapes so it stays centered across fonts/renderers.
function ExclamationMark({ cx, cy, color, height = 6.5 }: { cx: number; cy: number; color: string; height?: number }) {
  const topY = cy - height / 2;
  const stemH = height * 0.58;
  return (
    <g aria-hidden="true">
      <line x1={cx} y1={topY} x2={cx} y2={topY + stemH} stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <circle cx={cx} cy={cy + height / 2 - 0.8} r={0.9} fill={color} />
    </g>
  );
}

// Distinct shapes for every SPC state. When faded (excluded from limits), every
// state keeps its exact shape drawn hollow (outline) so a flagged point never
// looks unflagged. Combined states sit inside an 18 px red square frame.
export function MarkerShape({ cx, cy, kind, c, faded = false }: {
  cx: number; cy: number; kind: MarkerKind; c: SpcPalette; faded?: boolean;
}) {
  const hollowAttr = faded ? "true" : undefined;
  switch (kind) {
    case "normal":
      return (
        <circle
          cx={cx} cy={cy} r={4}
          fill={faded ? c.paper : c.result}
          stroke={faded ? c.result : c.paper}
          strokeWidth={faded ? 1.75 : 1.5}
          data-marker="normal"
          data-hollow={hollowAttr}
        />
      );
    case "excluded":
      return (
        <circle
          cx={cx} cy={cy} r={4}
          fill={c.paper}
          stroke={c.result}
          strokeWidth={1.75}
          data-marker="excluded"
          data-hollow="true"
        />
      );
    case "barSwatch":
      return (
        <rect
          x={cx - 6} y={cy - 5} width={12} height={11} rx={2}
          fill={c.result} fillOpacity={0.8}
          data-marker="barSwatch"
        />
      );
    case "boxPlot":
      return (
        <g data-marker="boxPlot">
          <line x1={cx} x2={cx} y1={cy - 7} y2={cy - 4} stroke={c.result} strokeWidth={1.3} />
          <line x1={cx} x2={cx} y1={cy + 4} y2={cy + 7} stroke={c.result} strokeWidth={1.3} />
          <line x1={cx - 3} x2={cx + 3} y1={cy - 7} y2={cy - 7} stroke={c.result} strokeWidth={1.3} />
          <line x1={cx - 3} x2={cx + 3} y1={cy + 7} y2={cy + 7} stroke={c.result} strokeWidth={1.3} />
          <rect x={cx - 5} y={cy - 4} width={10} height={8} fill={c.result} fillOpacity={0.2} stroke={c.result} strokeWidth={1.3} />
        </g>
      );
    case "boxMedian":
      return <line x1={cx - 6} x2={cx + 6} y1={cy} y2={cy} stroke={c.mean} strokeWidth={2.5} data-marker="boxMedian" />;
    case "boxOutlier":
      return <circle cx={cx} cy={cy} r={3.5} fill={c.paper} stroke={c.flagged} strokeWidth={1.5} data-marker="boxOutlier" />;
    case "rule":
      return (
        <rect
          x={cx - 4.5} y={cy - 4.5} width={9} height={9}
          fill={faded ? c.paper : c.flagged}
          stroke={faded ? c.flagged : c.paper}
          strokeWidth={faded ? 1.75 : 1}
          data-marker="rule"
          data-hollow={hollowAttr}
        />
      );
    case "alert":
      return (
        <polygon
          points={trianglePoints(cx, cy, 6, 6.2, 4.8)}
          fill={faded ? c.paper : c.level.AlertLevel}
          stroke={faded ? c.level.AlertLevel : c.paper}
          strokeWidth={faded ? 1.75 : 1}
          data-marker="alert"
          data-hollow={hollowAttr}
        />
      );
    case "action":
      return (
        <polygon
          points={diamondPoints(cx, cy, 6.2)}
          fill={faded ? c.paper : c.level.ActionLevel}
          stroke={faded ? c.level.ActionLevel : c.paper}
          strokeWidth={faded ? 1.75 : 1}
          data-marker="action"
          data-hollow={hollowAttr}
        />
      );
    case "oos":
      return (
        <g data-marker="oos" data-hollow={hollowAttr}>
          <polygon
            points={octagonPoints(cx, cy, 6.8)}
            fill={faded ? c.paper : c.level.OutOfSpecification}
            stroke={faded ? c.level.OutOfSpecification : c.paper}
            strokeWidth={faded ? 1.75 : 1}
          />
          <ExclamationMark cx={cx} cy={cy} color={faded ? c.level.OutOfSpecification : c.paper} height={6.8} />
        </g>
      );
    case "rule-alert":
      return (
        <g data-marker="rule-alert" data-hollow={hollowAttr}>
          <rect x={cx - 9} y={cy - 9} width={18} height={18} fill={c.paper} stroke={c.flagged} strokeWidth={1.75} data-frame="18" />
          <polygon
            points={trianglePoints(cx, cy, 5.2, 5.2, 4.2)}
            fill={faded ? c.paper : c.level.AlertLevel}
            stroke={faded ? c.level.AlertLevel : undefined}
            strokeWidth={faded ? 1.5 : undefined}
          />
        </g>
      );
    case "rule-action":
      return (
        <g data-marker="rule-action" data-hollow={hollowAttr}>
          <rect x={cx - 9} y={cy - 9} width={18} height={18} fill={c.paper} stroke={c.flagged} strokeWidth={1.75} data-frame="18" />
          <polygon
            points={diamondPoints(cx, cy, 5.8)}
            fill={faded ? c.paper : c.level.ActionLevel}
            stroke={faded ? c.level.ActionLevel : undefined}
            strokeWidth={faded ? 1.5 : undefined}
          />
        </g>
      );
    case "rule-oos":
      return (
        <g data-marker="rule-oos" data-hollow={hollowAttr}>
          <rect x={cx - 9} y={cy - 9} width={18} height={18} fill={c.paper} stroke={c.flagged} strokeWidth={1.75} data-frame="18" />
          <polygon
            points={octagonPoints(cx, cy, 6.2)}
            fill={faded ? c.paper : c.level.OutOfSpecification}
            stroke={faded ? c.level.OutOfSpecification : undefined}
            strokeWidth={faded ? 1.5 : undefined}
          />
          <ExclamationMark cx={cx} cy={cy} color={faded ? c.level.OutOfSpecification : c.paper} height={6.2} />
        </g>
      );
    case "mr-outside":
      return faded ? (
        <g data-marker="mr-outside" data-hollow="true">
          <path d={`M${cx - 5},${cy - 5} L${cx + 5},${cy + 5} M${cx + 5},${cy - 5} L${cx - 5},${cy + 5}`} stroke={c.paper} strokeWidth={6} strokeLinecap="round" />
          <path d={`M${cx - 5},${cy - 5} L${cx + 5},${cy + 5} M${cx + 5},${cy - 5} L${cx - 5},${cy + 5}`} stroke={c.flagged} strokeWidth={4.5} strokeLinecap="round" />
          <path d={`M${cx - 5},${cy - 5} L${cx + 5},${cy + 5} M${cx + 5},${cy - 5} L${cx - 5},${cy + 5}`} stroke={c.paper} strokeWidth={2} strokeLinecap="round" />
        </g>
      ) : (
        <g data-marker="mr-outside">
          <path d={`M${cx - 5},${cy - 5} L${cx + 5},${cy + 5} M${cx + 5},${cy - 5} L${cx - 5},${cy + 5}`} stroke={c.paper} strokeWidth={4.5} strokeLinecap="round" />
          <path d={`M${cx - 5},${cy - 5} L${cx + 5},${cy + 5} M${cx + 5},${cy - 5} L${cx - 5},${cy + 5}`} stroke={c.flagged} strokeWidth={2.5} strokeLinecap="round" />
        </g>
      );
  }
}

export function RuleNumberLabel({ x, y, text, fontSize, c }: {
  x: number; y: number; text: string; fontSize: number; c: SpcPalette;
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      fontSize={fontSize}
      fontWeight={700}
      fill={c.flagged}
      stroke={c.paper}
      strokeWidth={3.5}
      strokeLinejoin="round"
      paintOrder="stroke"
      data-rule-label="true"
    >
      {text}
    </text>
  );
}

export function LineSwatchSvg({ styleId, c, width = 22, y = 10, x = 0 }: {
  styleId: LineStyleId; c: SpcPalette; width?: number; y?: number; x?: number;
}) {
  const spec = LINE_STYLES[styleId];
  return (
    <line
      x1={x}
      y1={y}
      x2={x + width}
      y2={y}
      stroke={lineColorFor(styleId, c)}
      strokeWidth={spec.strokeWidth}
      strokeDasharray={spec.strokeDasharray}
      strokeLinecap={spec.strokeLinecap}
    />
  );
}

// Right-side limit labels placed using Recharts 3 axis scale hooks. Keeps swatch
// and leader in both desktop/capture and compact phone modes. When labels cannot
// fit in the plot height, reduces gap to font height and expands into safe bounds
// below the SVG title and above date axis text.
export function LimitLabelOverlay({
  entries,
  c,
  fontSize,
  rightMargin,
  showValueLabels,
  compact = false,
  titleBand = 0,
  endedSuffix
}: {
  entries: RawLimitEntry[];
  c: SpcPalette;
  fontSize: number;
  rightMargin: number;
  showValueLabels: boolean;
  compact?: boolean;
  titleBand?: number;
  endedSuffix: string;
}) {
  const yScale = useYAxisScale();
  const plotArea = usePlotArea();
  if (!yScale || !plotArea || entries.length === 0) return null;

  const merged = mergeLimitEntries(entries);
  const swatchXOffset = compact ? 11 : 16;
  const swatchW = compact ? 8 : 10;
  const labelXOffset = swatchXOffset + swatchW + (compact ? 3 : 4);
  const usableWidth = Math.max(36, rightMargin - labelXOffset - 2);

  const inputs = merged.flatMap((m) => {
    const py = yScale(m.value);
    if (py == null || Number.isNaN(py)) return [];
    const lines = formatLimitLabelLines(m, {
      showValueLabels,
      maxWidthPx: usableWidth,
      fontSize,
      compact,
      endedSuffix
    });
    return [{ id: m.id, targetY: py, lines }];
  });
  if (inputs.length === 0) return null;

  const lineHeight = fontSize + 2;
  const minY = plotArea.y + 4;
  const maxY = plotArea.y + plotArea.height - 4;
  const hardMinY = titleBand + Math.ceil(fontSize / 2) + 2;
  const hardMaxY = plotArea.y + plotArea.height + 2;
  const placed = resolveLimitLabelPositions(inputs, minY, maxY, 16, lineHeight, fontSize, hardMinY, hardMaxY);
  const byId = new Map(merged.map((m) => [m.id, m]));
  const plotRight = plotArea.x + plotArea.width;
  const swatchX = plotRight + swatchXOffset;
  const labelX = plotRight + labelXOffset;

  return (
    <g data-limit-labels="true" aria-hidden="true">
      {placed.map((p) => {
        const group = byId.get(p.id);
        if (!group) return null;
        const primary = group.entries[0];
        const firstLineY = p.y - ((p.lines.length - 1) * lineHeight) / 2;
        return (
          <g key={p.id} data-limit-label={p.id}>
            {p.needsLeader && (
              <polyline
                points={`${plotRight + 2},${p.targetY} ${plotRight + (compact ? 5 : 7)},${p.targetY} ${plotRight + (compact ? 8 : 12)},${p.y} ${swatchX - 2},${p.y}`}
                fill="none"
                stroke={c.muted}
                strokeWidth={0.9}
                data-leader="true"
              />
            )}
            {group.entries.length === 1 ? (
              <LineSwatchSvg styleId={primary.styleId} c={c} x={swatchX} y={p.y} width={swatchW} />
            ) : (
              <g>
                {group.entries.map((entry, idx) => {
                  const dy = (idx - (group.entries.length - 1) / 2) * 3.5;
                  return <LineSwatchSvg key={entry.id} styleId={entry.styleId} c={c} x={swatchX} y={p.y + dy} width={swatchW} />;
                })}
              </g>
            )}
            <text
              x={labelX}
              y={firstLineY}
              dominantBaseline="middle"
              fontSize={fontSize}
              fill={c.ink}
            >
              {p.lines.map((line, i) => (
                <tspan key={i} x={labelX} dy={i === 0 ? 0 : lineHeight}>{line}</tspan>
              ))}
            </text>
          </g>
        );
      })}
    </g>
  );
}

// Inline SVG content for a key positioned inside an SVG (standalone single-chart capture).
export function CaptureKeySvgContent({
  model,
  svgWidth,
  plotLeft,
  topOffset,
  fontSize = CAPTURE_FONT_SIZE,
  c
}: {
  model: ChartKeyModel;
  svgWidth: number;
  plotLeft: number;
  topOffset: number;
  fontSize?: number;
  c: SpcPalette;
}) {
  const { t } = useTranslation("reports");
  const layout = layoutCaptureKey(model, svgWidth, plotLeft, fontSize, t, topOffset);
  if (layout.height === 0) return null;
  return (
    <g data-marker-legend="svg" data-chart-key-group="true" aria-label={t("controlChart.markers.label")}>
      {layout.shapes.map((s) => (
        <g key={s.kind}>
          <MarkerShape cx={s.cx} cy={s.y} kind={s.kind} c={c} />
          <text x={s.textX} y={s.y + 4.5} fontSize={fontSize} fill={c.ink}>{s.label}</text>
        </g>
      ))}
      {layout.excludedNote && (
        <text x={layout.excludedNote.x} y={layout.excludedNote.y + 4.5} fontSize={fontSize} fill={c.muted}>{layout.excludedNote.label}</text>
      )}
      {layout.ruleNote && (
        <text x={layout.ruleNote.x} y={layout.ruleNote.y + 4.5} fontSize={fontSize} fill={c.muted}>{layout.ruleNote.label}</text>
      )}
      {layout.lines.map((l) => (
        <g key={l.styleId}>
          <LineSwatchSvg styleId={l.styleId} c={c} x={l.x} y={l.y} width={22} />
          <text x={l.textX} y={l.y + 4.5} fontSize={fontSize} fill={c.ink}>{l.label}</text>
        </g>
      ))}
      {layout.changedNote && (
        <text x={layout.changedNote.x} y={layout.changedNote.y + 4.5} fontSize={fontSize} fill={c.muted}>{layout.changedNote.label}</text>
      )}
      {layout.percentileNote && (
        <text x={layout.percentileNote.x} y={layout.percentileNote.y + 4.5} fontSize={fontSize} fill={c.muted}>{layout.percentileNote.label}</text>
      )}
    </g>
  );
}

// Standalone SVG key rendered below stacked I-MR charts in capture mode.
export function SpcCaptureKeySvg({
  model,
  width,
  plotLeft = PLOT_LEFT_EDGE_PX,
  fontSize = CAPTURE_FONT_SIZE,
  c
}: {
  model: ChartKeyModel;
  width: number;
  plotLeft?: number;
  fontSize?: number;
  c: SpcPalette;
}) {
  const { t } = useTranslation("reports");
  const layout = layoutCaptureKey(model, width, plotLeft, fontSize, t, 6);
  if (layout.height === 0) return null;
  return (
    <svg
      width={width}
      height={layout.height}
      viewBox={`0 0 ${width} ${layout.height}`}
      data-chart-key="svg"
      aria-label={t("controlChart.markers.label")}
      style={{ display: "block" }}
    >
      <CaptureKeySvgContent model={model} svgWidth={width} plotLeft={plotLeft} topOffset={6} fontSize={fontSize} c={c} />
    </svg>
  );
}

function formatLineKeyLabel(line: KeyLineItem, compact: boolean, t: (key: string, params?: KeyLabelParams) => string): string {
  if (!compact || line.compactParts.length === 0) {
    return t(line.labelKey, line.labelParams);
  }
  const endedSuffix = t("controlChart.spc.endedSuffix");
  return line.compactParts
    .map((part) => {
      const star = part.changed ? "*" : "";
      const ended = part.ended ? endedSuffix : "";
      return `${t(part.labelKey, part.labelParams)}${star}${ended} = ${part.value}`;
    })
    .join(", ");
}

// HTML 2-row key for on-screen charts. Wraps cleanly on 375 px screens.
export function SpcUnifiedKey({
  model,
  c,
  compact = false
}: {
  model: ChartKeyModel;
  c: SpcPalette;
  compact?: boolean;
}) {
  const { t } = useTranslation("reports");
  if (
    model.shapes.length === 0 &&
    !model.hasExcludedNote &&
    !model.hasRuleNumberNote &&
    model.lines.length === 0 &&
    !model.hasChangedLimitNote &&
    !model.percentileNote
  ) {
    return null;
  }
  return (
    <Box
      component="section"
      aria-label={t("controlChart.markers.label")}
      data-chart-key="html"
      sx={{
        pl: compact ? 0 : `${PLOT_LEFT_EDGE_PX}px`,
        pr: 1,
        pt: 0.75,
        pb: 0.5
      }}
    >
      {(model.shapes.length > 0 || model.hasExcludedNote || model.hasRuleNumberNote) && (
        <Stack
          component="ul"
          direction="row"
          useFlexGap
          sx={{ flexWrap: "wrap", gap: 1.75, listStyle: "none", m: 0, p: 0, mb: model.lines.length > 0 ? 0.75 : 0 }}
        >
          {model.shapes.map((s) => (
            <Box component="li" key={s.kind} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
              <svg width={20} height={20} viewBox="0 0 20 20" aria-hidden="true">
                <MarkerShape cx={10} cy={10} kind={s.kind} c={c} />
              </svg>
              <Typography component="span" sx={{ fontSize: 13, color: "text.primary", lineHeight: 1.3 }}>
                {t(s.labelKey)}
              </Typography>
            </Box>
          ))}
          {model.hasExcludedNote && (
            <Box component="li" sx={{ display: "inline-flex", alignItems: "center" }}>
              <Typography component="span" sx={{ fontSize: 13, color: "text.secondary", lineHeight: 1.3 }}>
                {t("controlChart.key.excludedHollowNote")}
              </Typography>
            </Box>
          )}
          {model.hasRuleNumberNote && (
            <Box component="li" sx={{ display: "inline-flex", alignItems: "center" }}>
              <Typography component="span" sx={{ fontSize: 13, color: "text.secondary", lineHeight: 1.3 }}>
                {t("controlChart.key.ruleNumberNote")}
              </Typography>
            </Box>
          )}
        </Stack>
      )}
      {model.lines.length > 0 && (
        <Stack
          component="ul"
          direction="row"
          useFlexGap
          sx={{ flexWrap: "wrap", gap: 1.75, listStyle: "none", m: 0, p: 0 }}
        >
          {model.lines.map((l) => (
            <Box component="li" key={l.styleId} sx={{ display: "inline-flex", alignItems: "center", gap: 0.75 }}>
              <svg width={24} height={14} viewBox="0 0 24 14" aria-hidden="true">
                <LineSwatchSvg styleId={l.styleId} c={c} x={0} y={7} width={24} />
              </svg>
              <Typography component="span" sx={{ fontSize: 13, color: "text.primary", lineHeight: 1.3 }}>
                {formatLineKeyLabel(l, compact, t)}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}
      {model.hasChangedLimitNote && (
        <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>
          {t("controlChart.key.changedLimitNote")}
        </Typography>
      )}
      {model.percentileNote && (
        <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>
          {t(model.percentileNote.labelKey, { count: model.percentileNote.count })}
        </Typography>
      )}
    </Box>
  );
}
