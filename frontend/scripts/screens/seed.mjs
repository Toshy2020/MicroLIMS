import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readEnvState, resolveEnvOutDir } from "./env.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, "..", "..");

function parseCliArgs(argv) {
  const result = { out: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const val = eq >= 0 ? arg.slice(eq + 1) : argv[i + 1];
    if (eq < 0 && val !== undefined && !val.startsWith("--")) i++;
    if (key === "out") result.out = val;
  }
  return result;
}

function generateUserPassword(prefix) {
  return `${prefix}!${crypto.randomBytes(3).toString("hex")}9Az`;
}

async function apiRequest(baseUrl, method, apiPath, { token, body } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${baseUrl}/api${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }

  if (!res.ok || (json && typeof json === "object" && json.success === false)) {
    const msg = json?.message || json?.title || text || `HTTP ${res.status}`;
    const err = new Error(`${method} /api${apiPath} failed (${res.status}): ${msg}`);
    err.status = res.status;
    err.body = json;
    throw err;
  }

  return json?.data ?? json;
}

async function login(baseUrl, username, password) {
  return apiRequest(baseUrl, "POST", "/auth/login", {
    body: { username, password }
  });
}

async function dismissFirstLoginOverlays(baseUrl, token, roleType, appVersion) {
  await apiRequest(baseUrl, "PUT", `/me/ui-state/${encodeURIComponent(`tour.${roleType}.v1`)}`, {
    token,
    body: { value: "skipped" }
  });
  await apiRequest(baseUrl, "PUT", `/me/ui-state/${encodeURIComponent("whatsNew.lastSeen")}`, {
    token,
    body: { value: appVersion }
  });
}

/**
 * Seeds fake users (5 roles + Arabic preference analyst), section memberships,
 * fake test/item master data, and fake samples in Registered, InTesting, and
 * AwaitingReview states strictly through the application's own REST API.
 */
export async function seedEnvironment(options = {}) {
  const outDir = resolveEnvOutDir(options.outDir);
  const state = readEnvState(outDir);
  const creds = JSON.parse(fs.readFileSync(state.credentialsPath, "utf8"));
  const apiUrl = state.apiUrl;

  const pkg = JSON.parse(
    fs.readFileSync(path.join(FRONTEND_DIR, "package.json"), "utf8")
  );
  const appVersion = pkg.version || "0.1.0";

  // 1. Sign in as initial seeded admin, rotate forced initial password.
  const initialAdminUser = creds.initialAdmin.username;
  const initialAdminPass = creds.initialAdmin.password;
  const adminFinalPassword = generateUserPassword("AdmShot");

  let adminLogin = await login(apiUrl, initialAdminUser, initialAdminPass);
  let adminPassword = initialAdminPass;
  if (adminLogin.mustChangePassword) {
    await apiRequest(apiUrl, "POST", "/auth/change-password", {
      token: adminLogin.token,
      body: { currentPassword: initialAdminPass, newPassword: adminFinalPassword }
    });
    adminLogin = await login(apiUrl, initialAdminUser, adminFinalPassword);
    adminPassword = adminFinalPassword;
  }
  await dismissFirstLoginOverlays(apiUrl, adminLogin.token, "SystemAdministrator", appVersion);

  creds.users.admin = {
    username: initialAdminUser,
    password: adminPassword,
    role: "SystemAdministrator",
    lang: "en"
  };

  // 2. Discover roles and laboratory sections.
  const roles = await apiRequest(apiUrl, "GET", "/roles", { token: adminLogin.token });
  const roleByType = new Map(roles.map((r) => [r.type, r]));
  const sections = await apiRequest(apiUrl, "GET", "/org/sections", { token: adminLogin.token });
  const microSection = sections.find((s) => s.sectionCode === "MICRO");
  const fpSection = sections.find((s) => s.sectionCode === "FP");

  const sectionMemberships = [];
  if (microSection) {
    sectionMemberships.push({ departmentId: microSection.departmentId, sectionId: microSection.sectionId });
  }
  if (fpSection) {
    sectionMemberships.push({
      departmentId: fpSection.departmentId,
      sectionId: fpSection.sectionId,
      physchemArea: "Both"
    });
  }

  // 3. Create users for Analyst, Reviewer, Section Head, QA, plus Arabic Analyst.
  const userSpecs = [
    { key: "analyst", username: "test_analyst1", fullName: "Test Analyst 1", roleType: "Analyst", lang: "en", assignSections: true },
    { key: "analyst_ar", username: "test_analyst_ar", fullName: "Test Analyst Arabic", roleType: "Analyst", lang: "ar", assignSections: true },
    { key: "reviewer", username: "test_reviewer1", fullName: "Test Reviewer 1", roleType: "Reviewer", lang: "en", assignSections: true },
    { key: "sectionhead", username: "test_sectionhead1", fullName: "Test Section Head 1", roleType: "SectionHead", lang: "en", assignSections: true },
    { key: "qa", username: "test_qa1", fullName: "Test QA 1", roleType: "Qa", lang: "en", assignSections: false }
  ];

  const userTokens = new Map();
  for (const spec of userSpecs) {
    const role = roleByType.get(spec.roleType);
    if (!role) {
      throw new Error(`Role "${spec.roleType}" not found in /api/roles.`);
    }
    const tempPassword = generateUserPassword("TmpShot");
    const finalPassword = generateUserPassword("UsrShot");

    const createdUser = await apiRequest(apiUrl, "POST", "/users", {
      token: adminLogin.token,
      body: {
        fullName: spec.fullName,
        username: spec.username,
        password: tempPassword,
        roleId: role.id,
        email: `${spec.username}@example.test`,
        jobTitle: `Fake ${spec.roleType}`,
        reason: "Seed disposable screenshot environment"
      }
    });

    if (spec.assignSections && sectionMemberships.length > 0) {
      await apiRequest(apiUrl, "PUT", `/org/users/${createdUser.id}/memberships`, {
        token: adminLogin.token,
        body: {
          memberships: sectionMemberships,
          reason: "Assign test lab sections for screenshot environment"
        }
      });
    }

    let userLogin = await login(apiUrl, spec.username, tempPassword);
    let activePassword = tempPassword;
    if (userLogin.mustChangePassword) {
      await apiRequest(apiUrl, "POST", "/auth/change-password", {
        token: userLogin.token,
        body: { currentPassword: tempPassword, newPassword: finalPassword }
      });
      userLogin = await login(apiUrl, spec.username, finalPassword);
      activePassword = finalPassword;
    }

    await dismissFirstLoginOverlays(apiUrl, userLogin.token, spec.roleType, appVersion);
    if (spec.lang === "ar") {
      await apiRequest(apiUrl, "PUT", "/me/ui-state/language", {
        token: userLogin.token,
        body: { value: "ar" }
      });
    }

    creds.users[spec.key] = {
      userId: createdUser.id,
      username: spec.username,
      password: activePassword,
      role: spec.roleType,
      lang: spec.lang
    };
    userTokens.set(spec.key, userLogin.token);
  }

  // 4. Create fake test definition, fake item, specification, and fake samples in 3 states.
  const sectionHeadToken = userTokens.get("sectionhead");
  const analystToken = userTokens.get("analyst");
  const analystPassword = creds.users.analyst.password;

  const causes = await apiRequest(apiUrl, "GET", "/masterdata/causes-of-testing", { token: sectionHeadToken });
  const routineCause = causes.find((c) => c.name === "Routine") ?? causes[0];
  if (!routineCause) {
    throw new Error("No Cause of Testing found in /api/masterdata/causes-of-testing.");
  }

  let stages = await apiRequest(apiUrl, "GET", "/masterdata/production-stages", { token: sectionHeadToken });
  if (!Array.isArray(stages) || stages.length === 0) {
    const createdStage = await apiRequest(apiUrl, "POST", "/masterdata/production-stages", {
      token: sectionHeadToken,
      body: { name: "Final Stage", role: "Finished" }
    });
    stages = [createdStage];
  }
  const productionStageName = stages[0].name;

  const testDefs = await apiRequest(apiUrl, "GET", "/masterdata/test-definitions", { token: sectionHeadToken });
  let qualTest = testDefs.find((t) => t.code === "FAKE-QUAL-01");
  if (!qualTest) {
    qualTest = await apiRequest(apiUrl, "POST", "/masterdata/test-definitions", {
      token: sectionHeadToken,
      body: {
        code: "FAKE-QUAL-01",
        displayName: "Fake Appearance Check",
        sectionId: fpSection?.sectionId ?? null,
        workflowType: "Qualitative",
        equationType: "Qualitative",
        physchemArea: "FinishedProduct"
      }
    });
  }

  const items = await apiRequest(apiUrl, "GET", "/items", { token: sectionHeadToken });
  let fakeItem = items.find((i) => i.code === "FAKE-ITEM-001");
  if (!fakeItem) {
    fakeItem = await apiRequest(apiUrl, "POST", "/items", {
      token: sectionHeadToken,
      body: {
        name: "Fake Tablet Product 001",
        code: "FAKE-ITEM-001",
        category: "FinishedProduct",
        sopNumber: "SOP-FAKE-001",
        assignedTests: [
          { testCode: qualTest.code, displayName: qualTest.displayName }
        ]
      }
    });
  }

  const existingSpecs = await apiRequest(
    apiUrl,
    "GET",
    `/masterdata/specifications?itemId=${fakeItem.id}`,
    { token: sectionHeadToken }
  );
  let qualSpec = existingSpecs.find((s) => s.testCode === qualTest.code);
  if (!qualSpec) {
    qualSpec = await apiRequest(apiUrl, "POST", "/masterdata/specifications", {
      token: sectionHeadToken,
      body: {
        itemId: fakeItem.id,
        testCode: qualTest.code,
        parameterName: "Fake Appearance",
        limitType: "Qualitative",
        specLimit: "White fake tablet",
        expectedResultText: "White fake tablet"
      }
    });
  }

  const fpTargetSections = fpSection ? [fpSection.sectionId] : null;
  const seededSamples = [];

  // Sample 1: Registered (awaiting analyst / testing)
  const sampleRegistered = await apiRequest(apiUrl, "POST", "/samples", {
    token: analystToken,
    body: {
      itemId: fakeItem.id,
      causeOfTestingId: routineCause.id,
      sampleQuantity: "10 tablets",
      sampledBy: "Test Sampler 1",
      batchNumber: "FAKE-LOT-001",
      controlNumber: "FAKE-CTL-001",
      mfgDate: new Date(Date.now() - 10 * 86400_000).toISOString(),
      expDate: new Date(Date.now() + 365 * 86400_000).toISOString(),
      productionStage: productionStageName,
      targetSectionIds: fpTargetSections
    }
  });
  seededSamples.push({
    id: sampleRegistered.id,
    referenceNumber: sampleRegistered.referenceNumber,
    targetState: "Registered"
  });

  // Sample 2: In Testing (assigned to Test Analyst 1)
  const sampleInTesting = await apiRequest(apiUrl, "POST", "/samples", {
    token: sectionHeadToken,
    body: {
      itemId: fakeItem.id,
      causeOfTestingId: routineCause.id,
      sampleQuantity: "10 tablets",
      sampledBy: "Test Sampler 1",
      batchNumber: "FAKE-LOT-002",
      controlNumber: "FAKE-CTL-002",
      mfgDate: new Date(Date.now() - 10 * 86400_000).toISOString(),
      expDate: new Date(Date.now() + 365 * 86400_000).toISOString(),
      productionStage: productionStageName,
      targetSectionIds: fpTargetSections
    }
  });

  await apiRequest(apiUrl, "PUT", `/samples/${sampleInTesting.id}/assign-analyst`, {
    token: sectionHeadToken,
    body: {
      analystUserId: creds.users.analyst.userId,
      reason: "Assign fake sample for in-testing state"
    }
  });

  seededSamples.push({
    id: sampleInTesting.id,
    referenceNumber: sampleInTesting.referenceNumber,
    targetState: "InTesting (AssignedToAnalyst)"
  });

  // Sample 3: Awaiting Review (qualitative result recorded and signed by analyst)
  const sampleAwaitingReview = await apiRequest(apiUrl, "POST", "/samples", {
    token: sectionHeadToken,
    body: {
      itemId: fakeItem.id,
      causeOfTestingId: routineCause.id,
      sampleQuantity: "10 tablets",
      sampledBy: "Test Sampler 1",
      batchNumber: "FAKE-LOT-003",
      controlNumber: "FAKE-CTL-003",
      mfgDate: new Date(Date.now() - 10 * 86400_000).toISOString(),
      expDate: new Date(Date.now() + 365 * 86400_000).toISOString(),
      productionStage: productionStageName,
      targetSectionIds: fpTargetSections
    }
  });
  await apiRequest(apiUrl, "PUT", `/samples/${sampleAwaitingReview.id}/assign-analyst`, {
    token: sectionHeadToken,
    body: {
      analystUserId: creds.users.analyst.userId,
      reason: "Assign fake sample before qualitative result entry"
    }
  });

  const sample3Orders = await apiRequest(apiUrl, "GET", `/testorders/${sampleAwaitingReview.id}`, { token: analystToken });
  const qualOrder = (sample3Orders?.testOrders ?? []).find((o) => o.testCode === qualTest.code);
  if (qualOrder) {
    await apiRequest(apiUrl, "POST", `/test-workflow/${qualOrder.id}/record-qualitative-result`, {
      token: analystToken,
      body: {
        analysedAt: new Date().toISOString(),
        equipmentId: null,
        parameters: [
          {
            specificationId: qualSpec.id,
            conforms: true,
            observation: "White fake tablet conforms"
          }
        ],
        password: analystPassword,
        comment: "Fake result seeded via API for review queue"
      }
    });
  }
  seededSamples.push({
    id: sampleAwaitingReview.id,
    referenceNumber: sampleAwaitingReview.referenceNumber,
    targetState: "AwaitingReview"
  });

  fs.writeFileSync(state.credentialsPath, JSON.stringify(creds, null, 2) + "\n", "utf8");

  const notSeeded = [
    "Microbiology count-entry and pathogen confirmatory chains (require 18-120 h incubation elapsed)",
    "Media GPT evaluation release (requires 72 h minimum reading window)",
    "Water, Environmental Monitoring, and After-Cleaning scheduled samples",
    "HPLC / GC / ICP instrument runs, titration, dissolution, and stability pulls",
    "Completed MFA TOTP enrolment (uses fresh un-enrolled accounts)"
  ];

  const seedSummary = {
    seededAt: new Date().toISOString(),
    users: Object.entries(creds.users).map(([key, u]) => ({
      key,
      username: u.username,
      role: u.role,
      lang: u.lang
    })),
    testDefinitions: [qualTest.code],
    items: [fakeItem.code],
    samples: seededSamples,
    notSeeded
  };

  const summaryPath = path.join(outDir, "seed-summary.json");
  fs.writeFileSync(summaryPath, JSON.stringify(seedSummary, null, 2) + "\n", "utf8");
  return seedSummary;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const summary = await seedEnvironment({ outDir: args.out });
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
