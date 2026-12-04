import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "./api.ts";
import { buildDemoData } from "./demo-data.ts";

const config = { apiBaseUrl: "http://localhost", appBaseUrl: "http://localhost", outDir: ".", adminPassword: "temporary" };
function recorder(failAt?: string) {
  const calls: { actor: string; path: string; body?: unknown; ifMatch?: string }[] = [];
  const fixtures: Record<string, unknown> = {
    "/api/roles": ["System Administrator", "Section Head", "Analyst", "Reviewer", "QC Manager", "QA", "R&D Manager"].map((name, id) => ({ name, id: id + 1 })),
    "/api/org/sections": [{ sectionCode: "MICRO", departmentId: 1, sectionId: 2 }],
    "/api/items": [{ id: 10, version: 7, code: "FP-0001", sopNumber: "TEST" }],
    "/api/masterdata/test-definitions": [{ code: "TAMC", displayName: "Count", sectionId: 2, workflowType: "CountTest" }],
    "/api/media/released": [{ id: 20 }],
    "/api/inventory/equipment/active": [{ id: 30, code: "INC-F-ML-F-01-002" }],
    "/api/masterdata/causes-of-testing": [{ id: 40, name: "Routine" }],
    "/api/masterdata/production-stages": [{ id: 50, name: "B", role: "Bulk" }],
    "/api/samples/receive-batch": { samples: Array.from({ length: 5 }, (_, row) => ({ row, sampleId: row + 100 })).reverse() }
  };
  let nextUserId = 60;
  const login = async (_config: typeof config, actor: string, _password: string) => {
    const request = async <T>(path: string, body?: unknown, options?: { ifMatch?: string }): Promise<T> => {
      calls.push({ actor, path, body, ifMatch: options?.ifMatch });
      if (path === failAt) throw new ApiError(422, ["fixture refusal"], path);
      if (path === "/api/users") return { id: nextUserId++ } as T;
      if (path.endsWith("/summary")) {
        const sample = Number(path.split("/")[3]);
        return { version: 8, testOrders: [{ testOrderId: sample + 40, testCode: "TAMC" }] } as T;
      }
      if (path.endsWith("/current-step")) return { step: { stepName: "CountIncubation" } } as T;
      return fixtures[path] as T;
    };
    return { get: request, put: request, post: request };
  };
  return { calls, login };
}

test("review_and_approval_use_different_users", async () => {
  const { login, calls } = recorder();
  const demo = await buildDemoData(config, login);
  assert.deepEqual(demo.sampleIds, { received: 100, inTesting: 101, awaitingReview: 102, approved: 103, oos: 104 });
  assert.deepEqual(new Set(calls.filter((c) => c.path.endsWith("/record-result")).map((c) => c.actor)), new Set(["analysta"]));
  assert.deepEqual(new Set(calls.filter((c) => c.path.endsWith("/review/complete")).map((c) => c.actor)), new Set(["reviewer"]));
  assert.deepEqual(calls.filter((c) => c.path.endsWith("/approval/decide")).map((c) => c.actor), ["sectionhead"]);
});

test("steps_run_in_dependency_order", async () => {
  const { login, calls } = recorder();
  await buildDemoData(config, login);
  const paths = ["/api/auth/change-password", "/api/users", "/api/org/users/60/memberships", "/api/items/10",
    "/api/masterdata/specifications", "/api/media/released", "/api/samples/receive-batch", "/api/test-workflow/143/record-result",
    "/api/samples/103/review/complete", "/api/samples/103/approval/decide"];
  let previous = -1;
  for (const path of paths) {
    const index = calls.findIndex((call) => call.path === path);
    assert.ok(index > previous, path + " should follow its dependency");
    previous = index;
  }
  assert.equal(calls.find((call) => call.path === "/api/items/10")?.ifMatch, "7");
  assert.equal(calls.find((call) => call.path === "/api/samples/103/approval/decide")?.ifMatch, "8");
});

test("api_error_names_the_failing_step", async () => {
  const { login, calls } = recorder("/api/masterdata/specifications");
  await assert.rejects(buildDemoData(config, login), /configureItemAndSpecification: HTTP 422 .*fixture refusal/);
  assert.equal(calls.some((call) => call.path === "/api/samples/receive-batch"), false);
});
