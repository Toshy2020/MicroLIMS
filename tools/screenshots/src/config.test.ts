import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "./config.ts";

test("refuses_non_local_address", () => {
  for (const key of ["SHOTS_API_URL", "SHOTS_APP_URL"]) {
    assert.throws(() => loadConfig({ [key]: "https://lims.example.com", Seed__InitialAdminPassword: "test" }), /localhost/);
  }
});
test("accepts_localhost_and_127", () => {
  const config = loadConfig({ SHOTS_APP_URL: "http://localhost:3000", SHOTS_API_URL: "http://127.0.0.1:5000", Seed__InitialAdminPassword: "test" });
  assert.equal(config.appBaseUrl, "http://localhost:3000");
  assert.equal(config.apiBaseUrl, "http://127.0.0.1:5000");
});
test("refuses_empty_admin_password", () => {
  assert.throws(() => loadConfig({ Seed__InitialAdminPassword: "  " }), /InitialAdminPassword/);
});
