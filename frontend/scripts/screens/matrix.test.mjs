import { describe, expect, it } from "vitest";
import { computeViewport, expandMatrix, parseMatrixArgs } from "./matrix.mjs";

const SAMPLE_MANIFEST = [
  {
    path: "/my-work",
    slug: "my-work",
    module: "myWork",
    roles: ["analyst", "reviewer", "sectionhead", "qa", "admin"],
    states: ["default"],
    smoke: true
  },
  {
    path: "/receiving",
    slug: "receiving",
    module: "receiving",
    roles: ["analyst", "reviewer", "sectionhead"],
    states: ["default"],
    smoke: true
  },
  {
    path: "/admin/users",
    slug: "admin-users",
    module: "admin",
    roles: ["admin"],
    states: ["default"],
    smoke: false
  }
];

describe("matrix", () => {
  it("parses CLI flags cleanly", () => {
    expect(
      parseMatrixArgs([
        "--preset",
        "module:admin",
        "--themes=light,dark",
        "--widths",
        "1440,320",
        "--zoom",
        "200",
        "--lang",
        "ar",
        "--bench",
        "on"
      ])
    ).toMatchObject({
      preset: "module:admin",
      themes: "light,dark",
      widths: "1440,320",
      zoom: "200",
      lang: "ar",
      bench: "on"
    });
  });

  it("computes viewport dimensions including 200% zoom and 320px reflow", () => {
    expect(computeViewport(1440, 100)).toEqual({ width: 1440, height: 900, deviceScaleFactor: 1 });
    expect(computeViewport(768, 100)).toEqual({ width: 768, height: 1024, deviceScaleFactor: 1 });
    expect(computeViewport(320, 100)).toEqual({ width: 320, height: 720, deviceScaleFactor: 1 });
    expect(computeViewport(1440, 200)).toEqual({ width: 640, height: 450, deviceScaleFactor: 2 });
  });

  it("expands the smoke preset into 5 roles home + receiving light/dark 1440/768 plus ar, 320, and z200", () => {
    const shots = expandMatrix(SAMPLE_MANIFEST, { preset: "smoke" });
    // 5 roles on /my-work * 2 themes * 2 widths = 20
    // 3 roles on /receiving * 2 themes * 2 widths = 12
    // + 1 ar + 1 320 + 1 z200 = 35
    expect(shots).toHaveLength(35);

    const names = shots.map((s) => s.filename);
    expect(names).toContain("analyst--my-work--light--1440.png");
    expect(names).toContain("admin--my-work--dark--768.png");
    expect(names).toContain("sectionhead--receiving--light--1440.png");
    expect(names).toContain("analyst--my-work--light--1440--ar.png");
    expect(names).toContain("analyst--my-work--light--320.png");
    expect(names).toContain("analyst--my-work--light--1440--z200.png");
    expect(names).not.toContain("admin--admin-users--light--1440.png");
  });

  it("filters by module:<name> and explicit flags", () => {
    const shots = expandMatrix(SAMPLE_MANIFEST, {
      preset: "module:admin",
      themes: "dark",
      widths: "1440",
      zoom: "200",
      lang: "ar",
      bench: "on"
    });
    expect(shots).toHaveLength(1);
    expect(shots[0].filename).toBe("admin--admin-users--dark--1440--z200--ar--bench.png");
    expect(shots[0].viewport).toEqual({ width: 640, height: 450, deviceScaleFactor: 2 });
  });

  it("rejects unknown presets, invalid themes, and unsupported zoom values", () => {
    expect(() => expandMatrix(SAMPLE_MANIFEST, { preset: "bogus" })).toThrow(/Unknown preset/);
    expect(() => expandMatrix(SAMPLE_MANIFEST, { preset: "full", themes: "neon" })).toThrow(/Invalid theme/);
    expect(() => expandMatrix(SAMPLE_MANIFEST, { preset: "full", zoom: "150" })).toThrow(/Invalid --zoom.*100 or 200/);
    expect(() => expandMatrix(SAMPLE_MANIFEST, { preset: "full", zoom: [300] })).toThrow(/Invalid --zoom.*100 or 200/);
  });
});
