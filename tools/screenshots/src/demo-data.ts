// Endpoints: POST auth/login and auth/change-password; GET roles and org/sections;
// POST users; PUT org/users/{id}/memberships; GET items; PUT items/{id};
// GET masterdata/test-definitions, causes-of-testing and production-stages;
// POST masterdata/specifications; GET media/released and inventory/equipment/active;
// POST samples/receive-batch and sample-preparation[/confirm]; GET samples/{id}/summary;
// GET test-workflow/{id}/current-step;
// POST test-workflow/{id}/select-media, override-minimum-duration and record-result;
// POST samples/{id}/review/complete and samples/{id}/approval/decide. All under /api.
import { randomBytes } from "node:crypto";
import { ApiSession } from "./api.ts";
import type { Config } from "./config.ts";

export interface Credentials { username: string; password: string }
const roles = {
  sectionHead: ["Section Head", "Section Head A"],
  analystA: ["Analyst", "Analyst A"],
  analystB: ["Analyst", "Analyst B"],
  reviewer: ["Reviewer", "Reviewer A"],
  qcManager: ["QC Manager", "QC Manager A"],
  qa: ["QA", "QA A"],
  rdManager: ["R&D Manager", "R&D Manager A"]
} as const;
type DemoUser = "admin" | keyof typeof roles;
const sampleStates = ["received", "inTesting", "awaitingReview", "approved", "oos"] as const;
type SampleState = typeof sampleStates[number];
export interface DemoContext {
  users: Record<DemoUser, Credentials>;
  roleIds: Record<DemoUser, number>;
  sampleIds: Record<SampleState, number>;
  itemId: number;
  mediaLotId: number;
  equipmentId: number;
}

type Session = Pick<ApiSession, "get" | "put" | "post">;
type Login = (cfg: Config, username: string, password: string) => Promise<Session>;
interface Named { id: number; name: string }
interface Section { sectionId: number; departmentId: number; sectionCode: string }
interface Summary { version: number; testOrders: { testOrderId: number; testCode: string }[] }
const reason = "Set up disposable manual screenshot data.";
const password = () => "Aa1!" + randomBytes(24).toString("hex");
const version = (record: { version: number }) => ({ ifMatch: String(record.version) });

function requireRecord<T>(record: T | undefined, description: string): T {
  if (record === undefined) throw new Error("Missing " + description + ".");
  return record;
}

export async function buildDemoData(cfg: Config, login: Login = ApiSession.login) {
  const step = async <T>(run: () => Promise<T>, name = run.name): Promise<T> => {
    console.log(name);
    try {
      return await run();
    } catch (error) {
      throw new Error(name + ": " + (error instanceof Error ? error.message : String(error)), { cause: error });
    }
  };

  const { admin, adminCredentials } = await step(async function changeAdminPassword() {
    const bootstrap = await login(cfg, "admin", cfg.adminPassword);
    const adminCredentials = { username: "admin", password: password() };
    await bootstrap.post("/api/auth/change-password", { currentPassword: cfg.adminPassword, newPassword: adminCredentials.password });
    return { admin: await login(cfg, "admin", adminCredentials.password), adminCredentials };
  });

  const { users, roleIds, section, sessions } = await step(async function createUsersAndAssignSections() {
    const systemRoles = await admin.get<Named[]>("/api/roles");
    const sections = await admin.get<Section[]>("/api/org/sections");
    const section = requireRecord(sections.find((s) => s.sectionCode === "MICRO"), "Microbiology section");
    const users = { admin: adminCredentials } as Record<DemoUser, Credentials>;
    const roleIds = { admin: requireRecord(systemRoles.find((role) => role.name === "System Administrator"), "System Administrator role").id } as Record<DemoUser, number>;
    for (const key of Object.keys(roles) as (keyof typeof roles)[]) {
      const [roleName, fullName] = roles[key];
      const role = requireRecord(systemRoles.find((r) => r.name === roleName), roleName + " role");
      const username = key.toLowerCase();
      const initialPassword = password();
      const user = await admin.post<{ id: number }>("/api/users", { fullName, username, password: initialPassword, roleId: role.id, reason });
      await admin.put("/api/org/users/" + user.id + "/memberships", {
        memberships: [{ departmentId: section.departmentId, sectionId: section.sectionId }], reason
      });
      const firstLogin = await login(cfg, username, initialPassword);
      const newPassword = password();
      await firstLogin.post("/api/auth/change-password", { currentPassword: initialPassword, newPassword });
      users[key] = { username, password: newPassword };
      roleIds[key] = role.id;
    }
    const sessions = await Promise.all(
      (["sectionHead", "analystA", "reviewer"] as const).map((role) => login(cfg, users[role].username, users[role].password))
    );
    return { users, roleIds, section, sessions };
  });

  const [head, analyst, reviewer] = sessions;
  const { itemId, testCode } = await step(async function configureItemAndSpecification() {
    const items = await head.get<(Named & { code: string; version: number; sopNumber: string })[]>("/api/items");
    const item = requireRecord(items.find((entry) => entry.code === "FP-0001"), "seeded example item");
    const definitions = await head.get<{ code: string; displayName: string; workflowType: string; sectionId: number }[]>("/api/masterdata/test-definitions");
    const test = requireRecord(definitions.find((entry) => entry.code === "TAMC" &&
      entry.sectionId === section.sectionId && entry.workflowType === "CountTest"), "configured count test in the Test Master");
    await head.put("/api/items/" + item.id, {
      name: "Product A", code: item.code, sopNumber: item.sopNumber, category: "FinishedProduct",
      assignedTests: [{ testCode: test.code, displayName: test.displayName }]
    }, { ...version(item), reason });
    await head.post("/api/masterdata/specifications", {
      itemId: item.id, testCode: test.code, specLimit: "100", unit: "CFU/g", dilutionFactor: 1
    });
    return { itemId: item.id, testCode: test.code };
  });

  const { mediaLotId, equipmentId } = await step(async function confirmReleasedMediaAndEquipment() {
    const media = await head.get<{ id: number }[]>("/api/media/released");
    const equipment = await head.get<{ id: number; code: string }[]>("/api/inventory/equipment/active");
    return {
      mediaLotId: requireRecord(media[0], "released media lot").id,
      equipmentId: requireRecord(equipment.find((entry) => entry.code === "INC-F-ML-F-01-002"), "seeded active incubator").id
    };
  });

  const sampleIds = await step(async function receiveSamples() {
    const causes = await analyst.get<Named[]>("/api/masterdata/causes-of-testing");
    const stages = await analyst.get<(Named & { role: string })[]>("/api/masterdata/production-stages");
    const routine = requireRecord(causes.find((entry) => entry.name === "Routine"), "Routine cause of testing");
    const stage = requireRecord(stages.find((entry) => entry.role === "Bulk"), "Bulk production stage");
    const received = await analyst.post<{ samples: { row: number; sampleId: number }[] }>("/api/samples/receive-batch", {
      category: "Product",
      items: sampleStates.map((_, index) => ({
        itemId, causeOfTestingId: routine.id, sampleQuantity: "100 g", sampledBy: "Analyst A",
        batchNumber: "L-0001", controlNumber: "CTL-000" + (index + 1), productionStage: stage.name,
        targetSectionIds: [section.sectionId]
      }))
    });
    if (received.samples.length !== sampleStates.length) throw new Error("Expected five received samples.");
    const result = sampleStates.map((state, row) => [state, requireRecord(
      received.samples.find((sample) => sample.row === row), "received sample at row " + row
    ).sampleId]);
    return Object.fromEntries(result) as Record<SampleState, number>;
  });

  const summaryPath = (id: number) => "/api/samples/" + id + "/summary";
  await step(async function prepareSamples() {
    const prepared = [sampleIds.inTesting, sampleIds.awaitingReview, sampleIds.approved, sampleIds.oos];
    for (const [index, sampleId] of prepared.entries()) {
      const summary = await analyst.get<Summary>(summaryPath(sampleId));
      const signature = { sampleId, password: users.analystA.password };
      if (index === 0) {
        await analyst.post("/api/sample-preparation", { ...signature, amount: 10, technique: "Pour Plate" }, version(summary));
      } else {
        await analyst.post("/api/sample-preparation/confirm", signature, version(summary));
      }
    }
  });
  await step(async function recordTestResults() {
    for (const state of ["inTesting", "awaitingReview", "approved", "oos"] as const) {
      const summary = await analyst.get<Summary>(summaryPath(sampleIds[state]));
      const order = requireRecord(summary.testOrders.find((entry) => entry.testCode === testCode), "demo test order");
      const path = "/api/test-workflow/" + order.testOrderId;
      const current = await analyst.get<{ step: { stepName: string } | null }>(path + "/current-step");
      const { stepName } = requireRecord(current.step ?? undefined, "current count workflow step");
      await analyst.post(path + "/select-media", { stepName, mediaLotId, incubatorId: equipmentId }, version(summary));
      if (state === "inTesting") continue;
      await head.post(path + "/override-minimum-duration", {});
      await analyst.post(path + "/record-result", {
        stepName, rawPlateReadings: state === "oos" ? ["220", "220"] : ["40", "40"], dilutionFactor: 1
      });
    }
  });

  await step(async function reviewSamples() {
    for (const sampleId of [sampleIds.approved, sampleIds.oos]) {
      const summary = await reviewer.get<Summary>(summaryPath(sampleId));
      await reviewer.post("/api/samples/" + sampleId + "/review/complete", {
        password: users.reviewer.password, comment: reason, sectionId: section.sectionId
      }, version(summary));
    }
  });

  await step(async function approveSample() {
    const summary = await head.get<Summary>(summaryPath(sampleIds.approved));
    await head.post("/api/samples/" + sampleIds.approved + "/approval/decide", {
      password: users.sectionHead.password, decision: "Approve", comment: reason, sectionId: section.sectionId
    }, version(summary));
  });

  return { users, roleIds, itemId, sampleIds, mediaLotId, equipmentId } satisfies DemoContext;
}
