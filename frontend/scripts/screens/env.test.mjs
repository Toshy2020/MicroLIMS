import { describe, expect, it } from "vitest";
import { buildCleanDotnetEnv } from "./env.mjs";

describe("env", () => {
  it("strips inherited PORT, ASPNETCORE_URLS, and ConnectionStrings keys case-insensitively before applying overrides", () => {
    const cleaned = buildCleanDotnetEnv(
      {
        ASPNETCORE_URLS: "http://localhost:55001",
        ConnectionStrings__Default: "Host=localhost;Port=54329;Database=microlims_shots_1;Username=microlims_test"
      },
      {
        PATH: "C:\\Windows",
        port: "5000",
        PORT: "8080",
        aspnetcore_urls: "http://0.0.0.0:5000",
        ConnectionStrings__DefaultConnection: "Host=prod;Database=LIMSV2",
        "connectionstrings:default": "Host=prod;Database=LIMSV2",
        CUSTOM_VAR: "keep"
      }
    );

    expect(cleaned).toEqual({
      PATH: "C:\\Windows",
      CUSTOM_VAR: "keep",
      ASPNETCORE_URLS: "http://localhost:55001",
      ConnectionStrings__Default: "Host=localhost;Port=54329;Database=microlims_shots_1;Username=microlims_test"
    });
  });
});
