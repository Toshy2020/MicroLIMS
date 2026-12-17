import { describe, expect, it } from "vitest";
import {
  aggregateAxeResults,
  diffAxeSummaries,
  formatAxeSummaryCsv,
  parseAxeSummaryCsv,
  topAxeViolations
} from "./axeSummary.mjs";

describe("axeSummary", () => {
  it("aggregates violations across pages sorted by count desc, impact desc, id asc", () => {
    const rows = aggregateAxeResults([
      {
        page: "analyst--my-work--light--1440.png",
        violations: [
          { id: "color-contrast", impact: "serious", nodes: [{}, {}] },
          { id: "label", impact: "critical", nodes: [{}] }
        ]
      },
      {
        page: "admin--my-work--dark--768.png",
        violations: [
          { id: "color-contrast", impact: "serious", nodes: [{}, {}, {}] },
          { id: "region", impact: "moderate", nodes: [{}] }
        ]
      }
    ]);

    expect(rows).toEqual([
      {
        id: "color-contrast",
        impact: "serious",
        count: 5,
        pages: ["admin--my-work--dark--768.png", "analyst--my-work--light--1440.png"]
      },
      {
        id: "label",
        impact: "critical",
        count: 1,
        pages: ["analyst--my-work--light--1440.png"]
      },
      {
        id: "region",
        impact: "moderate",
        count: 1,
        pages: ["admin--my-work--dark--768.png"]
      }
    ]);

    expect(topAxeViolations(rows, 2).map((r) => r.id)).toEqual(["color-contrast", "label"]);
  });

  it("formats and round-trips CSV including multi-page quoting", () => {
    const rows = [
      { id: "color-contrast", impact: "serious", count: 5, pages: ["a.png", "b.png"] },
      { id: "label", impact: "critical", count: 1, pages: ["a,1.png"] }
    ];
    const csv = formatAxeSummaryCsv(rows);
    expect(csv).toBe(
      'id,impact,count,pages\ncolor-contrast,serious,5,a.png; b.png\nlabel,critical,1,"a,1.png"\n'
    );
    expect(parseAxeSummaryCsv(csv)).toEqual(rows);
  });

  it("computes per-rule deltas between before and after summaries", () => {
    const before = [
      { id: "color-contrast", impact: "serious", count: 5, pages: ["a.png"] },
      { id: "region", impact: "moderate", count: 2, pages: ["a.png"] }
    ];
    const after = [
      { id: "color-contrast", impact: "serious", count: 1, pages: ["a.png"] },
      { id: "heading-order", impact: "moderate", count: 1, pages: ["b.png"] }
    ];

    expect(diffAxeSummaries(before, after)).toEqual({
      beforeTotal: 7,
      afterTotal: 2,
      deltaTotal: -5,
      items: [
        { id: "color-contrast", impact: "serious", beforeCount: 5, afterCount: 1, delta: -4 },
        { id: "region", impact: "moderate", beforeCount: 2, afterCount: 0, delta: -2 },
        { id: "heading-order", impact: "moderate", beforeCount: 0, afterCount: 1, delta: 1 }
      ]
    });
  });
});
