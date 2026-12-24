import { describe, expect, it } from "vitest";
import {
  computeViewport,
  expandMatrix,
  expandMatrixWithMeta,
  parseMatrixArgs,
  resolveSeededRoutePath
} from "./matrix.mjs";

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
    expect(() => expandMatrix(SAMPLE_MANIFEST, { preset: "smoke", media: "audio" })).toThrow(/Invalid --media/);
  });

  it("parses --media print and --env-dir and resolves :id routes from seedIds", () => {
    expect(parseMatrixArgs(["--preset", "print", "--media", "print", "--env-dir", "C:/Temp/env"])).toMatchObject({
      preset: "print",
      media: "print",
      envDir: "C:/Temp/env"
    });

    expect(
      resolveSeededRoutePath(
        { path: "/samples/:id/coa", seedIdKey: "sampleId" },
        { sampleId: 42 }
      )
    ).toEqual({
      resolved: true,
      path: "/samples/42/coa",
      seedIdKey: "sampleId",
      reason: null
    });

    expect(
      resolveSeededRoutePath(
        { path: "/media/:id/report", seedIdKey: "mediaId" },
        {
          sampleId: 42,
          mediaId: null,
          skipped: { mediaId: "72h incubation required" }
        }
      )
    ).toEqual({
      resolved: false,
      path: null,
      seedIdKey: "mediaId",
      reason: "72h incubation required"
    });
  });

  it("expands the print preset at width 1440, light+dark, en, skipping unseeded :id routes", () => {
    const printManifest = [
      ...SAMPLE_MANIFEST,
      {
        path: "/samples/:id/coa",
        slug: "samples-id-coa",
        module: "print",
        roles: ["qa"],
        states: ["default"],
        print: true,
        seedIdKey: "sampleId"
      },
      {
        path: "/samples/:id/report",
        slug: "samples-id-report",
        module: "print",
        roles: ["qa"],
        states: ["default"],
        print: true,
        seedIdKey: "sampleId"
      },
      {
        path: "/media/:id/report",
        slug: "media-id-report",
        module: "print",
        roles: ["analyst"],
        states: ["default"],
        print: true,
        seedIdKey: "mediaId"
      },
      {
        path: "/cryovials/:id/report",
        slug: "cryovials-id-report",
        module: "print",
        roles: ["analyst"],
        states: ["default"],
        print: true,
        seedIdKey: "cryovialId"
      }
    ];

    const result = expandMatrixWithMeta(printManifest, {
      preset: "print",
      media: "print",
      seedIds: {
        sampleId: 17,
        mediaId: null,
        cryovialId: 9,
        skipped: { mediaId: "Incubation gate blocks instant release" }
      }
    });

    expect(result.skippedRoutes).toEqual([
      {
        path: "/media/:id/report",
        slug: "media-id-report",
        seedIdKey: "mediaId",
        reason: "Incubation gate blocks instant release"
      }
    ]);

    expect(result.shots.map((s) => ({
      filename: s.filename,
      pdfPath: s.pdfPath,
      path: s.path,
      role: s.role,
      theme: s.theme,
      width: s.width
    }))).toEqual([
      {
        filename: "qa--samples-id-coa--light--1440.png",
        pdfPath: "qa--samples-id-coa--light--1440.pdf",
        path: "/samples/17/coa",
        role: "qa",
        theme: "light",
        width: 1440
      },
      {
        filename: "qa--samples-id-coa--dark--1440.png",
        pdfPath: "qa--samples-id-coa--dark--1440.pdf",
        path: "/samples/17/coa",
        role: "qa",
        theme: "dark",
        width: 1440
      },
      {
        filename: "qa--samples-id-report--light--1440.png",
        pdfPath: "qa--samples-id-report--light--1440.pdf",
        path: "/samples/17/report",
        role: "qa",
        theme: "light",
        width: 1440
      },
      {
        filename: "qa--samples-id-report--dark--1440.png",
        pdfPath: "qa--samples-id-report--dark--1440.pdf",
        path: "/samples/17/report",
        role: "qa",
        theme: "dark",
        width: 1440
      },
      {
        filename: "analyst--cryovials-id-report--light--1440.png",
        pdfPath: "analyst--cryovials-id-report--light--1440.pdf",
        path: "/cryovials/9/report",
        role: "analyst",
        theme: "light",
        width: 1440
      },
      {
        filename: "analyst--cryovials-id-report--dark--1440.png",
        pdfPath: "analyst--cryovials-id-report--dark--1440.pdf",
        path: "/cryovials/9/report",
        role: "analyst",
        theme: "dark",
        width: 1440
      }
    ]);
  });
});
