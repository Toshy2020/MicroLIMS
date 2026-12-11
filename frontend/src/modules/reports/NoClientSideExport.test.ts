import { describe, expect, test } from "vitest";

const source = import.meta.glob<string>([
  "/src/modules/{reports,kpi}/**/*.{ts,tsx}",
  "!/src/modules/{reports,kpi}/**/*.test.{ts,tsx}"
], { query: "?raw", eager: true, import: "default" });

const SHARED_DOWNLOAD_HELPER = "/src/modules/reports/services/serverDownload.ts";

function hasClientSideExport(file: string, text: string): boolean {
  if (/window\s*\.\s*print\s*\(/.test(text)) return true;
  if (/new\s+Blob\s*\([^;]*text\/csv/.test(text)) return true;
  if (file === SHARED_DOWNLOAD_HELPER) return false;
  if (/URL\s*\.\s*createObjectURL/.test(text)) return true;
  return /new\s+Blob\s*\(/.test(text) && /text\/csv/.test(text);
}

describe("NoClientSideExport", () => {
  test("No_client_side_export_remains", () => {
    const violations = Object.entries(source)
      .filter(([file, text]) => hasClientSideExport(file, text))
      .map(([file]) => file);
    expect(Object.keys(source)).not.toHaveLength(0);
    expect(violations).toEqual([]);
  });

  test("catches_a_text_csv_Blob_built_across_statements_outside_shared_helper", () => {
    const split = [
      "const options = { type: 'text/csv;charset=utf-8;' };",
      "const blob = new Blob([csv], options);"
    ].join("\n");
    expect(hasClientSideExport("/src/modules/reports/components/Fake.tsx", split)).toBe(true);
    expect(hasClientSideExport(SHARED_DOWNLOAD_HELPER, "URL.createObjectURL(blob);")).toBe(false);
  });
});
