import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { AXE_WCAG_TAGS } from "./axeSummary.mjs";
import { resolveBrowserExecutable } from "./capture.mjs";
import {
  PILOT_REGISTER_ALLOWED_BUTTON_PATTERNS,
  PILOT_SUMMARY_ALLOWED_BUTTON_PATTERNS,
  buildPilotOpenButtonRegex,
  buildRoleOrder,
  checkSingleLabIsolation,
  compareAvailabilityReasons,
  compareHistoryEntries,
  compareLabAndStatus,
  compareListContext,
  compareSignatureManifests,
  detectForbiddenWriteControls,
  diffSeriousCriticalAxe,
  escapeRegex,
  evaluateFocusReturn,
  evaluateStopCriteria,
  extractListContext,
  normalizeText,
  parseCompareArgs,
  renderResultsMarkdown,
  verifySummaryIdentity
} from "./compare-tasks-helpers.mjs";
import { startEnv, teardownEnv } from "./env.mjs";
import { assertOutDirOutsideRepo, resolveWorktreeRoot } from "./guards.mjs";
import { seedEnvironment } from "./seed.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, "..", "..");
const REPO_ROOT = resolveWorktreeRoot(FRONTEND_DIR);
const AXE_SOURCE_PATH = path.join(FRONTEND_DIR, "node_modules", "axe-core", "axe.min.js");

const MICRO_ONLY_REVIEW_COMMENT = "MICRO-ONLY-REVIEW-NOTE-7741";
const MICRO_ONLY_APPROVE_COMMENT = "MICRO-ONLY-APPROVE-NOTE-8822";

const TARGET_ROLES = [
  { key: "analyst", roleType: "Analyst", username: "test_analyst1" },
  { key: "reviewer", roleType: "Reviewer", username: "test_reviewer1" },
  { key: "sectionhead", roleType: "SectionHead", username: "test_sectionhead1" }
];

const SAMPLE_STATUS_LABELS = {
  Received: ["Received", "مستلمة"],
  InTesting: ["Under Testing", "In Testing", "InTesting", "قيد الاختبار"],
  UnderReview: ["Pending Review", "Under Review", "UnderReview", "بانتظار المراجعة", "قيد المراجعة"],
  UnderApproval: ["Pending Approval", "Under Approval", "UnderApproval", "بانتظار الاعتماد", "قيد الاعتماد"],
  Approved: ["Approved", "معتمد", "معتمدة"],
  Rejected: ["Rejected", "مرفوض", "مرفوضة"],
  RetestRequested: ["Retest Requested", "Cancelled / Voided", "RetestRequested", "ملغاة / مبطلة"],
  Cancelled: ["Cancelled", "Cancelled / Voided", "ملغاة / مبطلة"],
  Voided: ["Voided", "Cancelled / Voided", "ملغاة / مبطلة"]
};

function genPassword(prefix) {
  return `${prefix}!${crypto.randomBytes(3).toString("hex")}9Az`;
}

async function apiRequest(baseUrl, method, apiPath, { token, body, headers: extraHeaders, _retryCount = 0 } = {}) {
  const headers = { Accept: "application/json", ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${baseUrl}/api${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  if (res.status === 429 && _retryCount < 3) {
    const retryAfterSec = Number(res.headers.get("retry-after")) || 15;
    await new Promise((r) => setTimeout(r, (retryAfterSec + 1) * 1000));
    return apiRequest(baseUrl, method, apiPath, { token, body, headers: extraHeaders, _retryCount: _retryCount + 1 });
  }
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

async function apiLogin(baseUrl, username, password) {
  return apiRequest(baseUrl, "POST", "/auth/login", { body: { username, password } });
}

async function dismissOverlays(apiUrl, token, roleType, appVersion) {
  await apiRequest(apiUrl, "PUT", `/me/ui-state/${encodeURIComponent(`tour.${roleType}.v1`)}`, {
    token,
    body: { value: "skipped" }
  });
  await apiRequest(apiUrl, "PUT", `/me/ui-state/${encodeURIComponent("whatsNew.lastSeen")}`, {
    token,
    body: { value: appVersion }
  });
}

async function ensureUser(apiUrl, adminToken, roleByType, appVersion, spec, memberships) {
  const role = roleByType.get(spec.roleType);
  if (!role) throw new Error(`Role "${spec.roleType}" not found in /api/roles.`);
  const tempPassword = genPassword("TmpCmp");
  const finalPassword = genPassword("UsrCmp");

  const created = await apiRequest(apiUrl, "POST", "/users", {
    token: adminToken,
    body: {
      fullName: spec.fullName,
      username: spec.username,
      password: tempPassword,
      roleId: role.id,
      email: `${spec.username}@example.test`,
      jobTitle: `Fake ${spec.roleType}`,
      reason: "Seed disposable receiving comparison environment"
    }
  });

  if (memberships.length > 0) {
    await apiRequest(apiUrl, "PUT", `/org/users/${created.id}/memberships`, {
      token: adminToken,
      body: {
        memberships,
        reason: "Assign lab section memberships for comparison"
      }
    });
  }

  let loginRes = await apiLogin(apiUrl, spec.username, tempPassword);
  let activePassword = tempPassword;
  if (loginRes.mustChangePassword) {
    await apiRequest(apiUrl, "POST", "/auth/change-password", {
      token: loginRes.token,
      body: { currentPassword: tempPassword, newPassword: finalPassword }
    });
    loginRes = await apiLogin(apiUrl, spec.username, finalPassword);
    activePassword = finalPassword;
  }
  await dismissOverlays(apiUrl, loginRes.token, spec.roleType, appVersion);
  if (spec.lang) {
    await apiRequest(apiUrl, "PUT", "/me/ui-state/language", {
      token: loginRes.token,
      body: { value: spec.lang }
    });
  }

  return {
    userId: created.id,
    username: spec.username,
    fullName: spec.fullName,
    password: activePassword,
    role: spec.roleType,
    lang: spec.lang || "en",
    token: loginRes.token
  };
}

async function tickAllExceptions(apiUrl, reviewerToken, sampleId, sectionId) {
  const exceptions = await apiRequest(
    apiUrl,
    "GET",
    `/samples/${sampleId}/review/exceptions?sectionId=${sectionId}`,
    { token: reviewerToken }
  );
  const items = Array.isArray(exceptions?.exceptions)
    ? exceptions.exceptions
    : Array.isArray(exceptions?.items)
    ? exceptions.items
    : [];
  for (const item of items) {
    if (item?.key && !item.seen) {
      await apiRequest(
        apiUrl,
        "PUT",
        `/samples/${sampleId}/review/exceptions/${encodeURIComponent(item.key)}/tick`,
        {
          token: reviewerToken,
          body: {
            sectionId,
            seen: true,
            comment: "Reviewed exception in comparison seed"
          }
        }
      );
    }
  }
}

async function receiveFpSample(apiUrl, token, params) {
  const now = Date.now();
  return apiRequest(apiUrl, "POST", "/samples", {
    token,
    body: {
      itemId: params.itemId,
      causeOfTestingId: params.causeId,
      sampleQuantity: "10 tablets",
      sampledBy: "Comparison Sampler",
      batchNumber: params.batchNumber,
      controlNumber: params.controlNumber,
      mfgDate: new Date(now - 10 * 86400_000).toISOString(),
      expDate: new Date(now + 365 * 86400_000).toISOString(),
      productionStage: params.productionStage,
      targetSectionIds: params.targetSectionIds
    }
  });
}

async function recordQualitative(apiUrl, token, password, sampleId, testCode, specId, conforms, observation, comment) {
  const detail = await apiRequest(apiUrl, "GET", `/testorders/${sampleId}`, { token });
  const order = (detail?.assignedTests ?? detail?.testOrders ?? []).find((o) => o.testCode === testCode);
  if (!order) {
    throw new Error(`Sample ${sampleId} has no test order for ${testCode}.`);
  }
  await apiRequest(
    apiUrl,
    "POST",
    `/test-workflow/${order.testOrderId ?? order.id}/record-qualitative-result`,
    {
      token,
      body: {
        analysedAt: new Date().toISOString(),
        equipmentId: null,
        parameters: [{ specificationId: specId, conforms, observation }],
        password,
        comment
      }
    }
  );
  return order.testOrderId ?? order.id;
}

/**
 * Seeds all extra data strictly through the app's REST API without altering seed.mjs output.
 */
async function seedComparisonExtras(envState) {
  const apiUrl = envState.apiUrl;
  const creds = JSON.parse(fs.readFileSync(envState.credentialsPath, "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(FRONTEND_DIR, "package.json"), "utf8"));
  const appVersion = pkg.version || "0.1.0";
  const notTestable = [];

  const adminLogin = await apiLogin(apiUrl, creds.users.admin.username, creds.users.admin.password);
  const analystLogin = await apiLogin(apiUrl, creds.users.analyst.username, creds.users.analyst.password);
  const reviewerLogin = await apiLogin(apiUrl, creds.users.reviewer.username, creds.users.reviewer.password);
  const shLogin = await apiLogin(apiUrl, creds.users.sectionhead.username, creds.users.sectionhead.password);

  const tokens = {
    admin: adminLogin.token,
    analyst: analystLogin.token,
    reviewer: reviewerLogin.token,
    sectionhead: shLogin.token
  };

  // Check default receive permissions per role; grant Samples.ReceiveOwnLab via Role API only if missing both.
  const roles = await apiRequest(apiUrl, "GET", "/roles", { token: tokens.admin });
  const roleByType = new Map(roles.map((r) => [r.type, r]));
  const userPermissionReport = [];

  for (const r of TARGET_ROLES) {
    const roleSummary = roleByType.get(r.roleType);
    const roleDetail = roleSummary ? await apiRequest(apiUrl, "GET", `/roles/${roleSummary.id}`, { token: tokens.admin }) : null;
    const rawPerms = roleDetail?.permissionCodes ?? roleDetail?.permissions ?? roleSummary?.permissionCodes ?? roleSummary?.permissions ?? [];
    const permCodes = (Array.isArray(rawPerms) ? rawPerms : []).map((p) => (typeof p === "string" ? p : p?.code)).filter(Boolean);
    const defaultReceivePermissions = permCodes.filter(
      (c) => c === "Samples.Receive" || c === "Samples.ReceiveOwnLab"
    );
    const grantedPermissions = [];
    if (defaultReceivePermissions.length === 0 && roleDetail) {
      await apiRequest(apiUrl, "PUT", `/roles/${roleDetail.id}/permissions`, {
        token: tokens.admin,
        body: {
          permissionCodes: [...permCodes, "Samples.ReceiveOwnLab"],
          reason: "Grant Samples.ReceiveOwnLab in disposable comparison DB after recording no-access",
          password: creds.users.admin.password
        }
      });
      grantedPermissions.push("Samples.ReceiveOwnLab");
    }
    userPermissionReport.push({
      key: r.key,
      username: r.username,
      role: r.roleType,
      defaultReceivePermissions,
      grantedPermissions
    });
  }

  const sections = await apiRequest(apiUrl, "GET", "/org/sections", { token: tokens.admin });
  const microSection = sections.find((s) => s.sectionCode === "MICRO");
  const fpSection = sections.find((s) => s.sectionCode === "FP");
  if (!fpSection || !microSection) {
    throw new Error("Expected both FP and MICRO sections to exist.");
  }
  const fpMembership = [{ departmentId: fpSection.departmentId, sectionId: fpSection.sectionId, physchemArea: "Both" }];

  // Extra users for single-lab isolation and NewSampleRequest SoD analysts
  const fpOnlyUser = await ensureUser(
    apiUrl,
    tokens.admin,
    roleByType,
    appVersion,
    { username: "test_fp_only1", fullName: "Test FP Only 1", roleType: "Analyst", lang: "en" },
    fpMembership
  );
  const retestAnalyst1 = await ensureUser(
    apiUrl,
    tokens.admin,
    roleByType,
    appVersion,
    { username: "test_analyst_r1", fullName: "Test Retest Analyst 1", roleType: "Analyst", lang: "en" },
    fpMembership
  );
  const retestAnalyst2 = await ensureUser(
    apiUrl,
    tokens.admin,
    roleByType,
    appVersion,
    { username: "test_analyst_r2", fullName: "Test Retest Analyst 2", roleType: "Analyst", lang: "en" },
    fpMembership
  );

  // Master data lookup
  const causes = await apiRequest(apiUrl, "GET", "/masterdata/causes-of-testing", { token: tokens.sectionhead });
  const routineCause = causes.find((c) => c.name === "Routine") ?? causes[0];
  const stages = await apiRequest(apiUrl, "GET", "/masterdata/production-stages", { token: tokens.sectionhead });
  const productionStage = stages[0].name;

  const items = await apiRequest(apiUrl, "GET", "/items", { token: tokens.sectionhead });
  const fakeItem = items.find((i) => i.code === "FAKE-ITEM-001");
  if (!fakeItem) throw new Error("FAKE-ITEM-001 not found after seed.mjs.");

  const specsFp = await apiRequest(apiUrl, "GET", `/masterdata/specifications?itemId=${fakeItem.id}`, { token: tokens.sectionhead });
  const qualSpecFp = specsFp.find((s) => s.testCode === "FAKE-QUAL-01");
  if (!qualSpecFp) throw new Error("FAKE-QUAL-01 specification not found.");

  // Create qualitative MICRO test + dual-lab item (no incubation wait needed!)
  const testDefs = await apiRequest(apiUrl, "GET", "/masterdata/test-definitions", { token: tokens.sectionhead });
  let microQualTest = testDefs.find((t) => t.code === "FAKE-QUAL-M1");
  if (!microQualTest) {
    microQualTest = await apiRequest(apiUrl, "POST", "/masterdata/test-definitions", {
      token: tokens.sectionhead,
      body: {
        code: "FAKE-QUAL-M1",
        displayName: "Fake Micro Appearance Check",
        sectionId: microSection.sectionId,
        workflowType: "Qualitative",
        equationType: "Qualitative"
      }
    });
  }

  let dualItem = items.find((i) => i.code === "FAKE-ITEM-DUAL");
  if (!dualItem) {
    dualItem = await apiRequest(apiUrl, "POST", "/items", {
      token: tokens.sectionhead,
      body: {
        name: "Fake Dual Lab Product",
        code: "FAKE-ITEM-DUAL",
        category: "FinishedProduct",
        sopNumber: "SOP-FAKE-DUAL",
        assignedTests: [
          { testCode: "FAKE-QUAL-01", displayName: "Fake Appearance Check" },
          { testCode: microQualTest.code, displayName: microQualTest.displayName }
        ]
      }
    });
  }

  const dualSpecs = await apiRequest(apiUrl, "GET", `/masterdata/specifications?itemId=${dualItem.id}`, { token: tokens.sectionhead });
  let dualFpSpec = dualSpecs.find((s) => s.testCode === "FAKE-QUAL-01");
  if (!dualFpSpec) {
    dualFpSpec = await apiRequest(apiUrl, "POST", "/masterdata/specifications", {
      token: tokens.sectionhead,
      body: {
        itemId: dualItem.id,
        testCode: "FAKE-QUAL-01",
        parameterName: "Fake Dual FP Appearance",
        limitType: "Qualitative",
        specLimit: "White fake tablet",
        expectedResultText: "White fake tablet"
      }
    });
  }
  let dualMicroSpec = dualSpecs.find((s) => s.testCode === microQualTest.code);
  if (!dualMicroSpec) {
    dualMicroSpec = await apiRequest(apiUrl, "POST", "/masterdata/specifications", {
      token: tokens.sectionhead,
      body: {
        itemId: dualItem.id,
        testCode: microQualTest.code,
        parameterName: "Fake Dual Micro Appearance",
        limitType: "Qualitative",
        specLimit: "Clear fake solution",
        expectedResultText: "Clear fake solution"
      }
    });
  }

  // 1. Two samples of the same item with near-identical batches (1 char apart), same day, different states
  const similarA = await receiveFpSample(apiUrl, tokens.sectionhead, {
    itemId: fakeItem.id,
    causeId: routineCause.id,
    productionStage,
    batchNumber: "CMP-LOT-10A",
    controlNumber: "CMP-CTL-10A",
    targetSectionIds: [fpSection.sectionId]
  });
  const similarB = await receiveFpSample(apiUrl, tokens.sectionhead, {
    itemId: fakeItem.id,
    causeId: routineCause.id,
    productionStage,
    batchNumber: "CMP-LOT-10B",
    controlNumber: "CMP-CTL-10B",
    targetSectionIds: [fpSection.sectionId]
  });
  await apiRequest(apiUrl, "PUT", `/samples/${similarB.id}/assign-analyst`, {
    token: tokens.sectionhead,
    body: { analystUserId: creds.users.analyst.userId, reason: "Assign similarB for comparison" }
  });
  await recordQualitative(
    apiUrl,
    tokens.analyst,
    creds.users.analyst.password,
    similarB.id,
    "FAKE-QUAL-01",
    qualSpecFp.id,
    true,
    "White fake tablet conforms",
    "Similar B recorded for review"
  );

  // 2. Dual-laboratory sample (received by test_analyst1 so MICRO reviewer/approver names are unambiguous leak markers!)
  const dualSample = await receiveFpSample(apiUrl, tokens.analyst, {
    itemId: dualItem.id,
    causeId: routineCause.id,
    productionStage,
    batchNumber: "CMP-DUAL-01",
    controlNumber: "CMP-CTL-DUAL",
    targetSectionIds: [fpSection.sectionId, microSection.sectionId]
  });
  await apiRequest(apiUrl, "PUT", `/samples/${dualSample.id}/assign-analyst`, {
    token: tokens.sectionhead,
    body: { analystUserId: creds.users.analyst.userId, reason: "Assign dual-lab sample" }
  });
  await recordQualitative(
    apiUrl,
    tokens.analyst,
    creds.users.analyst.password,
    dualSample.id,
    microQualTest.code,
    dualMicroSpec.id,
    true,
    "Clear fake solution conforms",
    "Dual-lab MICRO result"
  );
  await recordQualitative(
    apiUrl,
    tokens.analyst,
    creds.users.analyst.password,
    dualSample.id,
    "FAKE-QUAL-01",
    dualFpSpec.id,
    true,
    "White fake tablet conforms",
    "Dual-lab FP result"
  );
  await tickAllExceptions(apiUrl, tokens.reviewer, dualSample.id, microSection.sectionId);
  await apiRequest(apiUrl, "POST", `/samples/${dualSample.id}/review/complete`, {
    token: tokens.reviewer,
    body: {
      password: creds.users.reviewer.password,
      comment: MICRO_ONLY_REVIEW_COMMENT,
      sectionId: microSection.sectionId
    }
  });
  await apiRequest(apiUrl, "POST", `/samples/${dualSample.id}/approval/decide`, {
    token: tokens.sectionhead,
    body: {
      password: creds.users.sectionhead.password,
      decision: "Approve",
      comment: MICRO_ONLY_APPROVE_COMMENT,
      certificateRemarks: "MICRO approved",
      sectionId: microSection.sectionId
    }
  });

  // 3. Reviewer SoD refusal sample (reviewer performs qualitative test -> cannot review own work)
  const sodSample = await receiveFpSample(apiUrl, tokens.sectionhead, {
    itemId: fakeItem.id,
    causeId: routineCause.id,
    productionStage,
    batchNumber: "CMP-SOD-01",
    controlNumber: "CMP-CTL-SOD",
    targetSectionIds: [fpSection.sectionId]
  });
  let sodReady = false;
  try {
    await apiRequest(apiUrl, "PUT", `/samples/${sodSample.id}/assign-analyst`, {
      token: tokens.sectionhead,
      body: { analystUserId: creds.users.reviewer.userId, reason: "Assign reviewer to own work for SoD check" }
    });
    await recordQualitative(
      apiUrl,
      tokens.reviewer,
      creds.users.reviewer.password,
      sodSample.id,
      "FAKE-QUAL-01",
      qualSpecFp.id,
      true,
      "White fake tablet conforms",
      "Reviewer performed own test for SoD comparison"
    );
    sodReady = true;
  } catch (err) {
    notTestable.push(`Reviewer self-review SoD sample setup failed via API: ${err.message}`);
  }

  // 4. New-sample request / retest sharing item, batch, and control number
  let retestOrigin = null;
  let retestChildren = [];
  try {
    retestOrigin = await receiveFpSample(apiUrl, tokens.sectionhead, {
      itemId: fakeItem.id,
      causeId: routineCause.id,
      productionStage,
      batchNumber: "CMP-RET-01",
      controlNumber: "CMP-CTL-RET",
      targetSectionIds: [fpSection.sectionId]
    });
    await apiRequest(apiUrl, "PUT", `/samples/${retestOrigin.id}/assign-analyst`, {
      token: tokens.sectionhead,
      body: { analystUserId: creds.users.analyst.userId, reason: "Assign origin for NewSampleRequest" }
    });
    const originOrderId = await recordQualitative(
      apiUrl,
      tokens.analyst,
      creds.users.analyst.password,
      retestOrigin.id,
      "FAKE-QUAL-01",
      qualSpecFp.id,
      true,
      "White fake tablet conforms",
      "Origin result prior to NewSampleRequest"
    );
    await tickAllExceptions(apiUrl, tokens.reviewer, retestOrigin.id, fpSection.sectionId);
    await apiRequest(apiUrl, "POST", `/samples/${retestOrigin.id}/review/complete`, {
      token: tokens.reviewer,
      body: {
        password: creds.users.reviewer.password,
        comment: "Reviewed origin for NewSampleRequest",
        sectionId: fpSection.sectionId,
        retentionQuantity: 50,
        retentionQuantityUnit: "g"
      }
    });
    await apiRequest(apiUrl, "POST", `/samples/${retestOrigin.id}/approval/decide`, {
      token: tokens.sectionhead,
      body: {
        password: creds.users.sectionhead.password,
        decision: "NewSampleRequest",
        comment: "Seeded NewSampleRequest for identical batch/control comparison",
        selectedTestOrderIds: [originOrderId],
        newSampleAnalystOneId: retestAnalyst1.userId,
        newSampleAnalystTwoId: retestAnalyst2.userId,
        sectionId: fpSection.sectionId
      }
    });
    const pageData = await apiRequest(
      apiUrl,
      "GET",
      "/testorders/page?category=FinishedProduct&page=1&pageSize=100",
      { token: tokens.sectionhead }
    );
    retestChildren = (pageData?.items ?? []).filter(
      (s) => s.originSampleId === retestOrigin.id
    );
  } catch (err) {
    notTestable.push(`NewSampleRequest retest seeding failed via API: ${err.message}`);
  }

  // 5. Void signature sample (SampleVoided whole-sample signature)
  const voidSample = await receiveFpSample(apiUrl, tokens.sectionhead, {
    itemId: fakeItem.id,
    causeId: routineCause.id,
    productionStage,
    batchNumber: "CMP-VOID-01",
    controlNumber: "CMP-CTL-VOID",
    targetSectionIds: [fpSection.sectionId]
  });
  await apiRequest(apiUrl, "POST", `/samples/${voidSample.id}/void`, {
    token: tokens.sectionhead,
    body: {
      reason: "Seeded void signature check for comparison",
      password: creds.users.sectionhead.password
    }
  });

  // 6. OOS sample (non-conforming qualitative result + open investigation)
  let oosSample = null;
  let oosNumber = null;
  try {
    oosSample = await receiveFpSample(apiUrl, tokens.sectionhead, {
      itemId: fakeItem.id,
      causeId: routineCause.id,
      productionStage,
      batchNumber: "CMP-OOS-01",
      controlNumber: "CMP-CTL-OOS",
      targetSectionIds: [fpSection.sectionId]
    });
    await apiRequest(apiUrl, "PUT", `/samples/${oosSample.id}/assign-analyst`, {
      token: tokens.sectionhead,
      body: { analystUserId: creds.users.analyst.userId, reason: "Assign OOS comparison sample" }
    });
    await recordQualitative(
      apiUrl,
      tokens.analyst,
      creds.users.analyst.password,
      oosSample.id,
      "FAKE-QUAL-01",
      qualSpecFp.id,
      false,
      "Discolored fake tablet fails spec",
      "Non-conforming result for OOS check"
    );
    await tickAllExceptions(apiUrl, tokens.reviewer, oosSample.id, fpSection.sectionId);
    await apiRequest(apiUrl, "POST", `/samples/${oosSample.id}/review/complete`, {
      token: tokens.reviewer,
      body: {
        password: creds.users.reviewer.password,
        comment: "Reviewed OOS sample before opening investigation",
        sectionId: fpSection.sectionId,
        retentionQuantity: 50,
        retentionQuantityUnit: "g"
      }
    });
    const invList = await apiRequest(apiUrl, "GET", `/oos-investigations/for-sample/${oosSample.id}`, {
      token: tokens.sectionhead
    });
    if (Array.isArray(invList) && invList.length > 0) {
      oosNumber = invList[0].number;
    } else {
      const summary = await apiRequest(apiUrl, "GET", `/samples/${oosSample.id}/summary`, {
        token: tokens.sectionhead
      });
      const opened = await apiRequest(
        apiUrl,
        "POST",
        `/oos-investigations/for-sample/${oosSample.id}/sections/${fpSection.sectionId}/open`,
        {
          token: tokens.sectionhead,
          headers: { "If-Match": String(summary.version) }
        }
      );
      oosNumber = opened?.number ?? null;
    }
  } catch (err) {
    notTestable.push(`OOS sample setup encountered API limitation: ${err.message}`);
  }

  // 7. Page-2 filler rows (ensure >= 29 total samples so pageSize=25 has a real page 2)
  const initialPage = await apiRequest(
    apiUrl,
    "GET",
    "/testorders/page?category=FinishedProduct&page=1&pageSize=100",
    { token: tokens.sectionhead }
  );
  const existingCount = Number(initialPage?.totalCount ?? initialPage?.items?.length ?? 0);
  const needed = Math.max(0, 30 - existingCount);
  for (let i = 1; i <= needed; i++) {
    const pad = String(i).padStart(2, "0");
    await receiveFpSample(apiUrl, tokens.sectionhead, {
      itemId: fakeItem.id,
      causeId: routineCause.id,
      productionStage,
      batchNumber: `CMP-PAGE-${pad}`,
      controlNumber: `CMP-PCTL-${pad}`,
      targetSectionIds: [fpSection.sectionId]
    });
  }

  // Verify final counts & note untestable states
  notTestable.push("Microbiology count-entry and pathogen confirmatory chains (require 18-120h real incubation elapsed)");
  notTestable.push("Sample preparation signature on FP qualitative item (no media/diluent GPT-released lot without real incubation)");
  notTestable.push("Media GPT evaluation release (requires >=1h / 72h elapsed incubation)");

  const seededSummary = await apiRequest(
    apiUrl,
    "GET",
    "/testorders/page?category=FinishedProduct&page=1&pageSize=100",
    { token: tokens.sectionhead }
  );

  // Use the seed.mjs Approved sample for rich History + Signatures verification (Task 4)
  const seedIdsPath = path.join(envState.outDir, "seed-ids.json");
  const seedIds = fs.existsSync(seedIdsPath) ? JSON.parse(fs.readFileSync(seedIdsPath, "utf8")) : null;
  const approvedSampleId = seedIds?.sampleId ?? null;
  const approvedSample = approvedSampleId
    ? await apiRequest(apiUrl, "GET", `/samples/${approvedSampleId}/summary`, { token: tokens.sectionhead })
    : null;

  return {
    users: creds.users,
    tokens,
    userPermissionReport,
    fpSection,
    microSection,
    fpOnlyUser,
    extraUsers: [
      { username: fpOnlyUser.username, role: fpOnlyUser.role, sections: ["FP only"] },
      { username: retestAnalyst1.username, role: retestAnalyst1.role, sections: ["FP"] },
      { username: retestAnalyst2.username, role: retestAnalyst2.role, sections: ["FP"] }
    ],
    totalSamples: Number(seededSummary?.totalCount ?? seededSummary?.items?.length ?? 0),
    similarA: {
      id: similarA.id,
      referenceNumber: similarA.referenceNumber,
      batchNumber: "CMP-LOT-10A",
      controlNumber: "CMP-CTL-10A"
    },
    similarB: {
      id: similarB.id,
      referenceNumber: similarB.referenceNumber,
      batchNumber: "CMP-LOT-10B",
      controlNumber: "CMP-CTL-10B"
    },
    dualSample: {
      id: dualSample.id,
      referenceNumber: dualSample.referenceNumber,
      batchNumber: "CMP-DUAL-01",
      controlNumber: "CMP-CTL-DUAL"
    },
    sodSample: sodReady
      ? {
          id: sodSample.id,
          referenceNumber: sodSample.referenceNumber,
          batchNumber: "CMP-SOD-01",
          controlNumber: "CMP-CTL-SOD"
        }
      : null,
    retestOrigin: retestOrigin
      ? {
          id: retestOrigin.id,
          referenceNumber: retestOrigin.referenceNumber,
          batchNumber: "CMP-RET-01",
          controlNumber: "CMP-CTL-RET"
        }
      : null,
    retestChildren: retestChildren.map((s) => ({
      id: s.sampleId ?? s.id,
      referenceNumber: s.referenceNumber,
      batchNumber: s.batchNumber,
      controlNumber: s.controlNumber
    })),
    voidSample: {
      id: voidSample.id,
      referenceNumber: voidSample.referenceNumber,
      batchNumber: "CMP-VOID-01",
      controlNumber: "CMP-CTL-VOID"
    },
    oosSample: oosSample
      ? {
          id: oosSample.id,
          referenceNumber: oosSample.referenceNumber,
          batchNumber: "CMP-OOS-01",
          controlNumber: "CMP-CTL-OOS",
          oosNumber
        }
      : null,
    approvedSample: approvedSample
      ? {
          id: approvedSample.sampleId,
          referenceNumber: approvedSample.referenceNumber,
          batchNumber: approvedSample.batchNumber,
          controlNumber: approvedSample.controlNumber
        }
      : null,
    notTestable
  };
}

function attachTrackers(page) {
  const consoleErrors = [];
  const failedRequests = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    consoleErrors.push(err instanceof Error ? err.message : String(err));
  });
  page.on("requestfailed", (req) => {
    failedRequests.push({ url: req.url(), method: req.method(), failure: req.failure()?.errorText || "failed" });
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && !res.url().endsWith("/favicon.ico")) {
      failedRequests.push({ url: res.url(), method: res.request().method(), status: res.status() });
    }
  });
  return { consoleErrors, failedRequests };
}

async function loginViaRealPage(page, viteUrl, username, password) {
  await page.goto(`${viteUrl}/login`, { waitUntil: "domcontentloaded", timeout: 25_000 });
  const usernameInput = page.getByRole("textbox", { name: /^(Username|اسم المستخدم)/i });
  const passwordInput = page.getByLabel(/^(Password|كلمة المرور)(\s*\*)?$/i);
  await usernameInput.waitFor({ state: "visible", timeout: 15_000 });
  await usernameInput.fill(username);
  await passwordInput.fill(password);

  for (let attempt = 0; attempt < 4; attempt++) {
    const loginRespPromise = page
      .waitForResponse((res) => res.url().includes("/api/auth/login") && res.request().method() === "POST", {
        timeout: 15_000
      })
      .catch(() => null);
    await page.getByRole("button", { name: /^(Sign In|تسجيل الدخول)$/i }).click();
    const loginResp = await loginRespPromise;
    if (loginResp && loginResp.status() === 429 && attempt < 3) {
      const retryAfterSec = Number(loginResp.headers()["retry-after"]) || 15;
      await page.waitForTimeout((retryAfterSec + 1) * 1000);
      continue;
    }
    break;
  }

  await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 15_000 });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => null);
}

function logTask(rec) {
  console.log(
    `[${rec.role}/${rec.layout}/${rec.task}/${rec.width}/${rec.variant}] ${rec.completed ? "PASS" : "FAIL"} — ${rec.reason}`
  );
}

async function waitSettle(page) {
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => null);
  await page
    .waitForFunction(() => globalThis.document.querySelectorAll('[role="progressbar"]').length === 0, { timeout: 4_000 })
    .catch(() => null);
  await page.waitForTimeout(150);
}

async function runAxe(page, axeSource) {
  await page.addScriptTag({ content: axeSource });
  const raw = await page.evaluate(async (tags) => {
    return await globalThis.window.axe.run(globalThis.document, {
      runOnly: { type: "tag", values: tags }
    });
  }, AXE_WCAG_TAGS);
  return (raw.violations ?? []).map((v) => ({
    id: v.id,
    impact: v.impact,
    description: v.description,
    nodes: v.nodes?.length ?? 1
  }));
}

function shotPath(outDir, role, layout, task, width, variant = "default") {
  const safe = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, "-");
  return path.join(outDir, `${safe(role)}--${safe(layout)}--${safe(task)}--${width}--${safe(variant)}.png`);
}

async function searchOrPaginateToSample(page, layout, query, metrics) {
  const searchInput = page.getByRole("textbox", { name: /(Search|بحث|ابحث)/i });
  if ((await searchInput.count()) > 0 && (await searchInput.first().isVisible())) {
    await searchInput.first().fill(query);
    metrics.keyPresses += query.length;
    if (layout === "pilot") {
      // Wait for React Router's search transition to commit the filter chip and row state
      await page
        .getByText(new RegExp(`(Search|بحث):\\s*${escapeRegex(query)}`, "i"))
        .first()
        .waitFor({ state: "visible", timeout: 10_000 });
    }
    await waitSettle(page);
    return { usedSearch: true };
  }
  // Current /receiving layout renders TableToolbar with showSearch={false}.
  // Paginate until the row containing `query` appears (max 10 pages).
  for (let p = 0; p < 10; p++) {
    const matchRow = page.getByRole("row").filter({ hasText: query });
    const matchCard = page.getByRole("listitem").filter({ hasText: query });
    if ((await matchRow.count()) > 0 || (await matchCard.count()) > 0) {
      return { usedSearch: false, pageIndex: p + 1 };
    }
    const nextBtn = page.getByRole("button", { name: /(Go to next page|الصفحة التالية)/i });
    if ((await nextBtn.count()) === 0) break;
    const enabled = await nextBtn.first().isEnabled().catch(() => false);
    if (!enabled) break;
    try {
      await nextBtn.first().click({ timeout: 4_000 });
    } catch {
      break;
    }
    metrics.clicks += 1;
    metrics.scrolls += 1;
    await waitSettle(page);
  }
  return { usedSearch: false };
}

async function openSampleSummary(page, layout, sample, metrics) {
  if (layout === "pilot") {
    // Target strictly the row's dedicated summary opener button — never a non-waiting .count()
    // fallback that can match the MUI filter chip ("Search: <ref>").
    const openBtn = page.getByRole("button", {
      name: buildPilotOpenButtonRegex(sample.referenceNumber)
    });
    await openBtn.first().click();
    metrics.clicks += 1;
  } else {
    // Current layout: find the row containing the reference number and click the View Sample Details icon button.
    const row = page.getByRole("row").filter({ hasText: sample.referenceNumber }).first();
    const card = page.getByRole("listitem").filter({ hasText: sample.referenceNumber }).first();
    const container = (await row.count()) > 0 ? row : card;
    const viewBtn = container.getByRole("button", { name: /View Sample Details|عرض تفاصيل العينة/i });
    if ((await viewBtn.count()) > 0) {
      await viewBtn.first().click();
      metrics.clicks += 1;
    } else {
      // Fallback: first button inside the row's actions cell (Eye icon without tooltip aria-label)
      const moreBtn = container.getByRole("button", { name: new RegExp(`Sample actions for ${escapeRegex(sample.referenceNumber)}|إجراءات العينة للمرجع ${escapeRegex(sample.referenceNumber)}`, "i") });
      if ((await moreBtn.count()) > 0) {
        const actionCell = moreBtn.first().locator("xpath=ancestor::td[1]");
        const cellBtns = (await actionCell.count()) > 0 ? actionCell.getByRole("button") : container.getByRole("button");
        await cellBtns.first().click();
        metrics.clicks += 1;
      } else {
        await container.getByRole("button").first().click();
        metrics.clicks += 1;
      }
    }
  }
  const dialog = page.getByRole("dialog").first();
  await dialog.waitFor({ state: "visible", timeout: 12_000 });
  // Wait for skeleton/loading text to finish before callers inspect dialog text.
  await dialog
    .getByText(/(Loading sample summary|جارٍ تحميل ملخص العينة)/i)
    .waitFor({ state: "hidden", timeout: 10_000 })
    .catch(() => null);
  await dialog
    .getByText(/(Sample Identity|هوية العينة|Batch number|رقم الدفعة)/i)
    .first()
    .waitFor({ state: "visible", timeout: 10_000 })
    .catch(() => null);
  await waitSettle(page);
  return dialog;
}

async function closeSummaryDialog(page, dialog, metrics) {
  const closeBtn = dialog.getByRole("button", { name: /^(Close|إغلاق)$/i }).last();
  if ((await closeBtn.count()) > 0) {
    await closeBtn.click();
    metrics.clicks += 1;
  } else {
    await page.keyboard.press("Escape");
    metrics.keyPresses += 1;
  }
  await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => null);
  await page.waitForTimeout(350);
}

async function captureFailureEvidence(page, rec, outDir, role, layout, task, width, variant = "default") {
  if (!rec.url) {
    try { rec.url = page.url(); } catch { /* ignore */ }
  }
  if (!rec.completed && !rec.screenshot) {
    try {
      rec.screenshot = shotPath(outDir, role, layout, task, width, variant);
      await page.screenshot({ path: rec.screenshot, fullPage: true });
    } catch {
      // Keep url even if screenshot capture fails (e.g. crashed tab)
    }
  }
}

function statusCandidates(status) {
  return SAMPLE_STATUS_LABELS[status] ?? [status];
}

function baseRecord(role, layout, task, width, variant = "default") {
  return {
    role,
    layout,
    task,
    width,
    variant,
    url: "",
    completed: false,
    reason: "",
    wrongRecordOpened: false,
    serverTextMissingOrAltered: false,
    contextLostOnReturn: false,
    unreachableControl: false,
    forbiddenWriteControls: [],
    clicks: 0,
    keyPresses: 0,
    scrolls: 0,
    axeViolations: [],
    consoleErrors: [],
    failedRequests: [],
    screenshot: ""
  };
}

async function runSingleRoleComparison({
  browser,
  envState,
  extra,
  roleSpec,
  layoutOrder,
  outDir,
  axeSource,
  widths = [1440, 768],
  taskFilter = null,
  skipVariants = false
}) {
  const shouldRun = (id) => !taskFilter || taskFilter.some((t) => id.includes(t));
  const results = [];
  const apiUrl = envState.apiUrl;
  const viteUrl = envState.viteUrl;
  const roleToken = extra.tokens[roleSpec.key];
  const userCred = extra.users[roleSpec.key];
  const routeFor = (layout) => (layout === "pilot" ? "/receiving/pilot" : "/receiving");

  // Pre-fetch ground truth from API once per role
  const apiSimilarB = await apiRequest(apiUrl, "GET", `/samples/${extra.similarB.id}/summary`, { token: roleToken });
  const apiVoid = await apiRequest(apiUrl, "GET", `/samples/${extra.voidSample.id}/summary`, { token: roleToken });
  const apiApproved = extra.approvedSample
    ? await apiRequest(apiUrl, "GET", `/samples/${extra.approvedSample.id}/summary`, { token: roleToken })
    : null;
  const apiOos = extra.oosSample
    ? await apiRequest(apiUrl, "GET", `/samples/${extra.oosSample.id}/summary`, { token: roleToken })
    : null;

  // Pick the blocked-reason target for this role
  let blockedTarget = extra.similarB;
  let blockedSectionId = extra.fpSection.sectionId;
  if (roleSpec.key === "reviewer" && extra.sodSample) {
    blockedTarget = extra.sodSample;
  } else if (roleSpec.key === "sectionhead" && extra.oosSample) {
    blockedTarget = extra.oosSample;
  } else if (roleSpec.key === "analyst") {
    blockedTarget = extra.voidSample;
  }
  const apiSampleActions = await apiRequest(apiUrl, "GET", `/actions/sample/${blockedTarget.id}`, { token: roleToken });
  const apiSectionActions = await apiRequest(
    apiUrl,
    "GET",
    `/actions/sample/${blockedTarget.id}?sectionId=${blockedSectionId}`,
    { token: roleToken }
  );
  const apiBlockedActions = [
    ...(Array.isArray(apiSampleActions) ? apiSampleActions : []),
    ...(Array.isArray(apiSectionActions) ? apiSectionActions : [])
  ].filter((a) => a && a.allowed === false);

  for (const width of widths) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      locale: "en-US",
      colorScheme: "light"
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.setDefaultTimeout(10_000);
    const trackers = attachTrackers(page);
    try {
      await loginViaRealPage(page, viteUrl, userCred.username, userCred.password);
      for (const layout of layoutOrder) {

        // --- TASK 1a: Find similarB (not similarA) and open summary ---
        if (shouldRun("task1")) {
          const rec = baseRecord(roleSpec.key, layout, "task1-find-similar", width);
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, extra.similarB.batchNumber, rec);
            const dialog = await openSampleSummary(page, layout, extra.similarB, rec);
            const titleText = await dialog.getByRole("heading").first().innerText().catch(() => "");
            const bodyText = await dialog.innerText();
            const idCheck = verifySummaryIdentity(
              extra.similarB,
              bodyText,
              titleText,
              [extra.similarA.referenceNumber]
            );
            rec.wrongRecordOpened = idCheck.wrongRecordOpened;
            rec.completed = idCheck.ok;
            rec.reason = idCheck.ok
              ? `Opened ${extra.similarB.referenceNumber} (${extra.similarB.batchNumber})`
              : `Identity mismatch: missing=[${idCheck.missingFields.join(", ")}] wrongInTitle=[${idCheck.wrongRefsInTitle.join(", ")}]`;
            rec.url = page.url();
            rec.axeViolations = await runAxe(page, axeSource);
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task1-find-similar", width);
            await page.screenshot({ path: rec.screenshot, fullPage: true });
            await closeSummaryDialog(page, dialog, rec);
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task1-find-similar", width);
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 1b: Pick right retest sharing item/batch/control with origin ---
        if (shouldRun("task1") && extra.retestOrigin && extra.retestChildren.length > 0) {
          const targetRetest = extra.retestChildren[0];
          const forbiddenRefs = [
            extra.retestOrigin.referenceNumber,
            ...extra.retestChildren.slice(1).map((c) => c.referenceNumber)
          ];
          const rec = baseRecord(roleSpec.key, layout, "task1-find-similar", width, "retest-same-batch");
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, targetRetest.batchNumber, rec);
            // Expand origin row if current layout nests retests under origin
            if (layout === "current") {
              const expandBtn = page.getByRole("button", { name: /Expand retest chain/i });
              if ((await expandBtn.count()) > 0) {
                await expandBtn.first().click();
                rec.clicks += 1;
                await waitSettle(page);
              }
            }
            const dialog = await openSampleSummary(page, layout, targetRetest, rec);
            const titleText = await dialog.getByRole("heading").first().innerText().catch(() => "");
            const bodyText = await dialog.innerText();
            const idCheck = verifySummaryIdentity(targetRetest, bodyText, titleText, forbiddenRefs);
            rec.wrongRecordOpened = idCheck.wrongRecordOpened;
            rec.completed = idCheck.ok;
            rec.reason = idCheck.ok
              ? `Opened retest ${targetRetest.referenceNumber} (not origin ${extra.retestOrigin.referenceNumber})`
              : `Retest mismatch: missing=[${idCheck.missingFields.join(", ")}] wrongInTitle=[${idCheck.wrongRefsInTitle.join(", ")}]`;
            rec.url = page.url();
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task1-retest", width, "retest-same-batch");
            await page.screenshot({ path: rec.screenshot, fullPage: true });
            await closeSummaryDialog(page, dialog, rec);
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task1-retest", width, "retest-same-batch");
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 2: Read laboratory and current status; compare with API ---
        if (shouldRun("task2")) {
          const rec = baseRecord(roleSpec.key, layout, "task2-lab-status", width);
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, extra.similarB.referenceNumber, rec);
            const dialog = await openSampleSummary(page, layout, extra.similarB, rec);
            const bodyText = await dialog.innerText();
            const expectedLabs = (apiSimilarB.sections ?? []).map((s) => s.sectionName).filter(Boolean);
            const expectedStatuses = [
              { label: "sampleStatus", candidates: statusCandidates(apiSimilarB.status) }
            ];
            const check = compareLabAndStatus(expectedLabs, expectedStatuses, bodyText);
            rec.completed = check.ok;
            rec.serverTextMissingOrAltered = !check.ok;
            rec.reason = check.ok
              ? `Labs [${expectedLabs.join(", ")}] and status "${apiSimilarB.status}" match API`
              : `Missing labs=[${check.missingLabs.join(", ")}] statuses=[${check.missingStatuses.join(", ")}]`;
            rec.url = page.url();
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task2-lab-status", width);
            await page.screenshot({ path: rec.screenshot, fullPage: true });
            await closeSummaryDialog(page, dialog, rec);
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task2-lab-status", width);
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 3: Find why an action is blocked; compare with server reason ---
        if (shouldRun("task3")) {
          const rec = baseRecord(roleSpec.key, layout, "task3-blocked-reason", width);
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, blockedTarget.referenceNumber, rec);
            if (layout === "pilot") {
              const actionReqByObj = new Map();
              const actionReqLog = [];
              const onActionReq = (req) => {
                if (!req.url().includes("/api/actions/sample/")) return;
                const entry = { method: req.method(), path: req.url().replace(apiUrl, ""), startedAt: Date.now(), status: "pending", elapsedMs: null };
                actionReqByObj.set(req, entry);
                actionReqLog.push(entry);
              };
              const onActionDone = async (req) => {
                const entry = actionReqByObj.get(req);
                if (!entry) return;
                entry.elapsedMs = Date.now() - entry.startedAt;
                const res = await req.response().catch(() => null);
                entry.status = res ? String(res.status()) : "done";
              };
              const onActionFail = (req) => {
                const entry = actionReqByObj.get(req);
                if (!entry) return;
                entry.elapsedMs = Date.now() - entry.startedAt;
                entry.status = `FAILED:${req.failure()?.errorText || "error"}`;
              };
              page.on("request", onActionReq);
              page.on("requestfinished", onActionDone);
              page.on("requestfailed", onActionFail);
              try {
                const dialog = await openSampleSummary(page, layout, blockedTarget, rec);
                const jumpBtn = dialog.getByRole("button", { name: /What you can do/i });
                if ((await jumpBtn.count()) > 0) {
                  await jumpBtn.first().click();
                  rec.clicks += 1;
                  rec.scrolls += 1;
                  await page.waitForTimeout(200);
                }
                const dlgHandle = await dialog.elementHandle();
                const waitStart = Date.now();
                let slowAvailability = false;
                try {
                  await page.waitForFunction(
                    (el) => !/(Checking what you can do|جارٍ التحقق)/i.test(el?.textContent || ""),
                    dlgHandle,
                    { timeout: 10_000 }
                  );
                } catch {
                  slowAvailability = true;
                }
                rec.url = page.url();
                if (slowAvailability) {
                  const elapsedMs = Date.now() - waitStart;
                  const reqSummary = actionReqLog.map((r) => `${r.method} ${r.path} (${r.status}, ${r.elapsedMs ?? Date.now() - r.startedAt}ms)`).join("; ");
                  rec.completed = false;
                  rec.serverTextMissingOrAltered = true;
                  rec.reason = `Slow action availability check (>10s, waited ${elapsedMs}ms): "Checking what you can do..." still visible; requests=[${reqSummary || "none observed"}]`;
                  rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task3-blocked-reason", width);
                  await page.screenshot({ path: rec.screenshot, fullPage: true });
                  await closeSummaryDialog(page, dialog, rec);
                } else {
                  const bodyText = await dialog.innerText();
                  // Filter to the actions the pilot displays (sample + section scope)
                  const relevantBlocked = apiBlockedActions.filter((a) =>
                    [
                      "sample.void",
                      "sample.assign",
                      "review.complete",
                      "approval.approve",
                      "approval.reject",
                      "approval.retestRetainedSample",
                      "approval.newSampleRequest"
                    ].includes(a.action)
                  );
                  const check = compareAvailabilityReasons(relevantBlocked, bodyText);
                  rec.completed = check.ok;
                  rec.serverTextMissingOrAltered = !check.ok;
                  rec.reason = check.ok
                    ? `All ${check.blockedCount} blocked reason(s) on ${blockedTarget.referenceNumber} match server`
                    : `Missing/altered refusal(s): ${check.missingReasons.map((m) => `${m.action}="${m.expectedReason}"`).join("; ")}`;
                  rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task3-blocked-reason", width);
                  await page.screenshot({ path: rec.screenshot, fullPage: true });
                  await closeSummaryDialog(page, dialog, rec);
                }
              } finally {
                page.off("request", onActionReq);
                page.off("requestfinished", onActionDone);
                page.off("requestfailed", onActionFail);
              }
            } else {
              // Current layout: check action menu (for sample.void/sample.assign) AND summary dialog (for review/approval)
              let combinedText = "";
              const row = page.getByRole("row").filter({ hasText: blockedTarget.referenceNumber }).first();
              const card = page.getByRole("listitem").filter({ hasText: blockedTarget.referenceNumber }).first();
              const container = (await row.count()) > 0 ? row : card;
              const moreBtn = container.getByRole("button", { name: new RegExp(`Sample actions for ${escapeRegex(blockedTarget.referenceNumber)}`, "i") });
              if ((await moreBtn.count()) > 0) {
                await moreBtn.first().click();
                rec.clicks += 1;
                await waitSettle(page);
                const menu = page.getByRole("menu").first();
                if ((await menu.count()) > 0) {
                  combinedText += "\n" + (await menu.innerText());
                }
                await page.keyboard.press("Escape");
                rec.keyPresses += 1;
                await page.waitForTimeout(150);
              }
              const dialog = await openSampleSummary(page, layout, blockedTarget, rec);
              combinedText += "\n" + (await dialog.innerText());
              const relevantBlocked = apiBlockedActions.filter((a) =>
                [
                  "sample.void",
                  "sample.assign",
                  "review.complete",
                  "approval.approve",
                  "approval.reject"
                ].includes(a.action)
              );
              const check = compareAvailabilityReasons(relevantBlocked, combinedText);
              rec.completed = check.ok;
              rec.serverTextMissingOrAltered = !check.ok;
              rec.reason = check.ok
                ? `All ${check.blockedCount} blocked reason(s) on ${blockedTarget.referenceNumber} match server`
                : `Missing/altered refusal(s): ${check.missingReasons.map((m) => `${m.action}="${m.expectedReason}"`).join("; ")}`;
              rec.url = page.url();
              rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task3-blocked-reason", width);
              await page.screenshot({ path: rec.screenshot, fullPage: true });
              await closeSummaryDialog(page, dialog, rec);
            }
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task3-blocked-reason", width);
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 4a: History and signatures on Approved sample ---
        if (shouldRun("task4") && apiApproved && extra.approvedSample) {
          const rec = baseRecord(roleSpec.key, layout, "task4-history-signatures", width);
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, extra.approvedSample.referenceNumber, rec);
            const dialog = await openSampleSummary(page, layout, extra.approvedSample, rec);
            if (layout === "pilot") {
              const sigJump = dialog.getByRole("button", { name: /Signatures/i });
              if ((await sigJump.count()) > 0) {
                await sigJump.first().click();
                rec.clicks += 1;
                rec.scrolls += 1;
                await page.waitForTimeout(250);
              }
            }
            const bodyText = await dialog.innerText();
            const expectedSigs = apiApproved.signatures ?? [];
            const sigCheck = compareSignatureManifests(expectedSigs, bodyText, { checkUtc: true, checkMeaning: true });
            const histCheck = compareHistoryEntries(apiApproved.timeline ?? [], bodyText, { checkUtc: true });
            rec.completed = sigCheck.ok && histCheck.ok;
            rec.serverTextMissingOrAltered = !rec.completed;
            const issues = [];
            if (!sigCheck.ok) {
              issues.push(`signatures: ${sigCheck.missing.map((m) => `${m.printedName}(${m.meaning}): ${m.problems.join("/")}`).join("; ")}`);
            }
            if (!histCheck.ok) {
              issues.push(`history: ${histCheck.missingEvents.map((e) => `${e.eventType}: ${e.problems.join("/")}`).join("; ")}`);
            }
            rec.reason = rec.completed
              ? `${expectedSigs.length} signature(s) and ${(apiApproved.timeline ?? []).length} event(s) match API (name/meaning/UTC)`
              : issues.join(" | ");
            rec.url = page.url();
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task4-history-signatures", width);
            await page.screenshot({ path: rec.screenshot, fullPage: true });
            await closeSummaryDialog(page, dialog, rec);
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task4-history-signatures", width);
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 4b: Void signature shown or explained ---
        if (shouldRun("task4")) {
          const rec = baseRecord(roleSpec.key, layout, "task4-void-signature", width, "void-signature");
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, extra.voidSample.referenceNumber, rec);
            const dialog = await openSampleSummary(page, layout, extra.voidSample, rec);
            if (layout === "pilot") {
              const sigJump = dialog.getByRole("button", { name: /Signatures/i });
              if ((await sigJump.count()) > 0) {
                await sigJump.first().click();
                rec.clicks += 1;
                rec.scrolls += 1;
                await page.waitForTimeout(250);
              }
            }
            const bodyText = await dialog.innerText();
            const voidSigs = (apiVoid.signatures ?? []).filter((s) => s.meaning === "SampleVoided");
            if (voidSigs.length === 0) {
              rec.completed = true;
              rec.reason = "Server returned no SampleVoided signature on voided sample";
            } else {
              const sigCheck = compareSignatureManifests(voidSigs, bodyText, { checkUtc: true, checkMeaning: true });
              rec.completed = sigCheck.ok;
              rec.serverTextMissingOrAltered = !sigCheck.ok;
              rec.reason = sigCheck.ok
                ? "SampleVoided signature manifested with name, meaning, and UTC time"
                : `Missing void signature detail: ${sigCheck.missing.map((m) => m.problems.join("/")).join("; ")}`;
            }
            rec.url = page.url();
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task4-void-signature", width, "void-signature");
            await page.screenshot({ path: rec.screenshot, fullPage: true });
            await closeSummaryDialog(page, dialog, rec);
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task4-void-signature", width, "void-signature");
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 4c: OOS traceability shown or explained ---
        if (shouldRun("task4") && apiOos && extra.oosSample) {
          const rec = baseRecord(roleSpec.key, layout, "task4-oos-traceability", width, "oos");
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, extra.oosSample.referenceNumber, rec);
            const dialog = await openSampleSummary(page, layout, extra.oosSample, rec);
            const bodyText = normalizeText(await dialog.innerText());
            const expectedInv = extra.oosSample.oosNumber;
            const showsInv = expectedInv ? bodyText.includes(expectedInv) : /OOS|out-of-specification|non-conforming/i.test(bodyText);
            const tellsScope = /does not show.*OOS/i.test(bodyText);
            rec.completed = showsInv || tellsScope;
            rec.serverTextMissingOrAltered = !rec.completed;
            rec.reason = showsInv
              ? `OOS reference ${expectedInv ?? "(status)"} shown`
              : tellsScope
              ? "Pilot states full OOS details are not shown"
              : `OOS investigation ${expectedInv ?? ""} neither shown nor explained`;
            rec.url = page.url();
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task4-oos-traceability", width, "oos");
            await page.screenshot({ path: rec.screenshot, fullPage: true });
            await closeSummaryDialog(page, dialog, rec);
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task4-oos-traceability", width, "oos");
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 5: Return to list preserving search, filter, sort, page, and focus on row ---
        if (shouldRun("task5")) {
          const rec = baseRecord(roleSpec.key, layout, "task5-return-context", width);
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);

            // First navigate to page 2 if pagination exists and wait for the page-1 first row to swap out
            const firstRowBefore =
              layout === "pilot"
                ? await page.getByRole("button", { name: /^Open summary for /i }).first().getAttribute("aria-label").catch(() => "")
                : await page.getByRole("button", { name: /^Sample actions for /i }).first().getAttribute("aria-label").catch(() => "");
            const nextBtn = page.getByRole("button", { name: /Go to next page/i });
            let navigatedToPage2 = false;
            if ((await nextBtn.count()) > 0 && (await nextBtn.first().isEnabled())) {
              await nextBtn.first().click();
              rec.clicks += 1;
              await page
                .waitForFunction(
                  (prev) => {
                    const el = globalThis.document.querySelector(
                      'button[aria-label^="Open summary for "], button[aria-label^="Sample actions for "]'
                    );
                    const cur = el?.getAttribute("aria-label") || "";
                    return cur !== "" && cur !== prev;
                  },
                  firstRowBefore,
                  { timeout: 6_000 }
                )
                .catch(() => null);
              await waitSettle(page);
              navigatedToPage2 = true;
            }
            const page2Url = page.url();

            // Also pick the first row on page 2 to open and close
            let targetRef = null;
            if (layout === "pilot") {
              const firstOpen = page.getByRole("button", { name: /^Open summary for /i }).first();
              if ((await firstOpen.count()) > 0) {
                const label = await firstOpen.getAttribute("aria-label");
                targetRef = label?.replace(/^Open summary for /i, "").trim() || null;
              }
            } else {
              const firstMore = page.getByRole("button", { name: /^Sample actions for /i }).first();
              if ((await firstMore.count()) > 0) {
                const label = await firstMore.getAttribute("aria-label");
                targetRef = label?.replace(/^Sample actions for /i, "").trim() || null;
              }
            }

            if (!targetRef) {
              throw new Error("Could not find a row on page 2 to test return context and focus.");
            }

            const beforeCtx = extractListContext(page2Url);
            const dialog = await openSampleSummary(page, layout, { referenceNumber: targetRef }, rec);
            await closeSummaryDialog(page, dialog, rec);
            await page.waitForTimeout(300);

            const afterCtx = extractListContext(page.url());
            const ctxDiff = compareListContext(beforeCtx, afterCtx);

            const activeInfo = await page.evaluate(() => {
              const el = globalThis.document.activeElement;
              const isBody = !el || el === globalThis.document.body || el === globalThis.document.documentElement;
              const row = el?.closest?.("tr, li") ?? null;
              return {
                activeIsBody: isBody,
                activeTag: el?.tagName?.toLowerCase() ?? "none",
                activeName: el?.getAttribute?.("aria-label") || el?.textContent?.trim() || "",
                activeRowText: row?.textContent?.trim() || ""
              };
            });
            const focusCheck = evaluateFocusReturn({
              targetReference: targetRef,
              ...activeInfo
            });

            rec.contextLostOnReturn = !ctxDiff.ok || !focusCheck.ok;
            rec.completed = ctxDiff.ok && focusCheck.ok;
            const reasons = [];
            if (!navigatedToPage2) reasons.push("page 2 button unavailable/disabled");
            if (!ctxDiff.ok) reasons.push(`URL context lost: ${ctxDiff.diffs.join(", ")}`);
            if (!focusCheck.ok) reasons.push(`Focus not returned: ${focusCheck.reason}`);
            rec.reason = rec.completed
              ? `Preserved page ${afterCtx.page} and returned focus to ${targetRef}`
              : reasons.join(" | ");
            rec.url = page.url();
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task5-return-context", width);
            await page.screenshot({ path: rec.screenshot, fullPage: true });
          } catch (err) {
            rec.completed = false;
            rec.contextLostOnReturn = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task5-return-context", width);
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }

        // --- TASK 6 (Pilot only): no write control except Receive + Open in current layout ---
        if (layout === "pilot" && shouldRun("task6")) {
          const rec = baseRecord(roleSpec.key, layout, "task6-pilot-readonly-and-handoff", width);
          const startConsole = trackers.consoleErrors.length;
          const startFailed = trackers.failedRequests.length;
          try {
            await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
            await waitSettle(page);
            await searchOrPaginateToSample(page, layout, extra.similarB.referenceNumber, rec);

            // Inspect buttons inside <main> on the register page
            const regButtons = await page.getByRole("main").getByRole("button").evaluateAll((els) =>
              els.map((el) => el.getAttribute("aria-label") || el.textContent || "").map((s) => s.trim()).filter(Boolean)
            );
            const forbiddenReg = detectForbiddenWriteControls(regButtons, PILOT_REGISTER_ALLOWED_BUTTON_PATTERNS);

            const dialog = await openSampleSummary(page, layout, extra.similarB, rec);
            const dlgButtons = await dialog.getByRole("button").evaluateAll((els) =>
              els.map((el) => el.getAttribute("aria-label") || el.textContent || "").map((s) => s.trim()).filter(Boolean)
            );
            const forbiddenDlg = detectForbiddenWriteControls(dlgButtons, PILOT_SUMMARY_ALLOWED_BUTTON_PATTERNS);
            rec.forbiddenWriteControls = [...forbiddenReg, ...forbiddenDlg];

            // Test "Open <ref> in current layout" lands on the same sample
            const openCurrentLink = dialog.getByRole("link", {
              name: new RegExp(`Open ${escapeRegex(extra.similarB.referenceNumber)} in current layout`, "i")
            });
            let handoffOk = false;
            let handoffNote = "";
            if ((await openCurrentLink.count()) === 0) {
              rec.unreachableControl = true;
              handoffNote = `Missing "Open ${extra.similarB.referenceNumber} in current layout" link`;
            } else {
              await openCurrentLink.first().click();
              rec.clicks += 1;
              await page.waitForURL((u) => u.pathname === "/receiving", { timeout: 10_000 });
              await waitSettle(page);
              // Wait for /receiving table rows (and search input) to finish loading
              await page
                .getByRole("textbox", { name: /(Search|بحث|ابحث)/i })
                .first()
                .waitFor({ state: "visible", timeout: 10_000 })
                .catch(() => null);
              await page
                .getByRole("row")
                .filter({ hasText: extra.similarB.referenceNumber })
                .first()
                .waitFor({ state: "visible", timeout: 10_000 })
                .catch(() => null);
              await waitSettle(page);
              rec.url = page.url();
              const landedText = normalizeText(await page.getByRole("main").innerText());
              const handoffRowCount = await page.getByRole("row").count();
              const handoffUrlHasRef =
                page.url().includes(encodeURIComponent(extra.similarB.referenceNumber)) ||
                page.url().includes(extra.similarB.referenceNumber);
              const showsTarget = landedText.includes(extra.similarB.referenceNumber);
              const searchVisible = await page
                .getByRole("textbox", { name: /(Search|بحث|ابحث)/i })
                .first()
                .isVisible()
                .catch(() => false);
              // Strictly verify that /receiving actually narrowed to the handed-off sample
              // (header + 1 data row = 2 rows) and shows the search input so it can be cleared.
              handoffOk = showsTarget && handoffRowCount <= 2 && searchVisible;
              handoffNote = handoffOk
                ? `Handoff landed on /receiving filtered to ${extra.similarB.referenceNumber} (${handoffRowCount} rows, searchVisible=${searchVisible})`
                : `Handoff URL has ?q=${extra.similarB.referenceNumber} (urlHasRef=${handoffUrlHasRef}), showsTarget=${showsTarget}, searchVisible=${searchVisible}, rows=${handoffRowCount}`;
            }

            rec.url = rec.url || page.url();
            rec.completed = rec.forbiddenWriteControls.length === 0 && handoffOk;
            rec.reason = rec.completed
              ? `Read-only allowlist clean; ${handoffNote}`
              : [
                  rec.forbiddenWriteControls.length ? `Unexpected controls: [${rec.forbiddenWriteControls.join(", ")}]` : "",
                  handoffNote
                ]
                  .filter(Boolean)
                  .join(" | ");
            rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task6-pilot-readonly-and-handoff", width);
            await page.screenshot({ path: rec.screenshot, fullPage: true });
          } catch (err) {
            rec.completed = false;
            rec.unreachableControl = true;
            rec.reason = err.message;
            await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task6-pilot-readonly-and-handoff", width);
          }
          rec.consoleErrors = trackers.consoleErrors.slice(startConsole);
          rec.failedRequests = trackers.failedRequests.slice(startFailed);
          logTask(rec);
          results.push(rec);
        }
      }
    } finally {
      await context.close();
    }
  }

  // --- TASK 1 special variants: 320px, Arabic (RTL), and keyboard-only ---
  const variants = skipVariants
    ? []
    : [
        { variant: "320px", width: 320, lang: "en", keyboardOnly: false },
        { variant: "arabic-rtl", width: 1440, lang: "ar", keyboardOnly: false },
        { variant: "keyboard-only", width: 1440, lang: "en", keyboardOnly: true }
      ];

  for (const v of variants) {
    for (const layout of layoutOrder) {
      const rec = baseRecord(roleSpec.key, layout, "task1-find-similar", v.width, v.variant);
      if (v.lang === "ar") {
        await apiRequest(apiUrl, "PUT", "/me/ui-state/language", { token: roleToken, body: { value: "ar" } });
      } else {
        await apiRequest(apiUrl, "PUT", "/me/ui-state/language", { token: roleToken, body: { value: "en" } });
      }

      const context = await browser.newContext({
        viewport: { width: v.width, height: 800 },
        locale: v.lang === "ar" ? "ar" : "en-US",
        colorScheme: "light"
      });
      const page = await context.newPage();
    page.setDefaultTimeout(10_000);
      const trackers = attachTrackers(page);
      try {
        await loginViaRealPage(page, viteUrl, userCred.username, userCred.password);
        await page.goto(`${viteUrl}${routeFor(layout)}`, { waitUntil: "domcontentloaded", timeout: 25_000 });
        await waitSettle(page);

        if (v.lang === "ar") {
          const docDir = await page.evaluate(() => globalThis.document.documentElement.dir || "ltr");
          if (docDir !== "rtl") {
            throw new Error(`Expected dir="rtl" in Arabic mode, got "${docDir}"`);
          }
        }

        if (v.keyboardOnly) {
          const searchInput = page.getByRole("textbox", { name: /(Search|بحث|ابحث)/i });
          const hasSearch = (await searchInput.count()) > 0 && (await searchInput.first().isVisible());
          if (hasSearch) {
            await searchInput.first().focus();
            await page.keyboard.type(extra.similarB.batchNumber);
            rec.keyPresses += extra.similarB.batchNumber.length;
            await waitSettle(page);
          } else {
            // Current /receiving has no search box; paginate via keyboard (Tab + Enter on Next page)
            // if similarB is not on page 1.
            for (let p = 0; p < 5; p++) {
              const rowMatch = page.getByRole("row").filter({ hasText: extra.similarB.referenceNumber });
              if ((await rowMatch.count()) > 0) break;
              const nextBtn = page.getByRole("button", { name: /Go to next page/i });
              if ((await nextBtn.count()) === 0 || !(await nextBtn.first().isEnabled())) break;
              await nextBtn.first().focus();
              await page.keyboard.press("Enter");
              rec.keyPresses += 1;
              await page
                .getByRole("row")
                .filter({ hasText: extra.similarB.referenceNumber })
                .first()
                .waitFor({ state: "visible", timeout: 4_000 })
                .catch(() => null);
              await waitSettle(page);
            }
            // Start Tab traversal near the target row rather than from page header if pagination ran
            const targetRow = page.getByRole("row").filter({ hasText: extra.similarB.referenceNumber }).first();
            if ((await targetRow.count()) > 0) {
              await targetRow.focus().catch(() => null);
            }
          }

          // Navigate via Tab alone until focused element belongs to similarB's opener
          let opened = false;
          for (let step = 0; step < 80; step++) {
            await page.keyboard.press("Tab");
            rec.keyPresses += 1;
            const info = await page.evaluate((targetRef) => {
              const el = globalThis.document.activeElement;
              const label = el?.getAttribute?.("aria-label") || el?.textContent?.trim() || "";
              return {
                tag: el?.tagName?.toLowerCase() || "",
                label,
                matchesPilotOpen: label.includes(`Open summary for ${targetRef}`),
                matchesRef: label.includes(targetRef) && el?.tagName?.toLowerCase() === "button",
                matchesActions: label.includes(`Sample actions for ${targetRef}`)
              };
            }, extra.similarB.referenceNumber);

            if (layout === "pilot" && (info.matchesPilotOpen || info.matchesRef)) {
              await page.keyboard.press("Enter");
              rec.keyPresses += 1;
              opened = true;
              break;
            }
            if (layout === "current" && (info.label.includes("View Sample Details") || info.matchesActions)) {
              if (info.matchesActions) {
                // Shift+Tab once reaches the Eye icon button immediately before "Sample actions for ..."
                await page.keyboard.press("Shift+Tab");
                rec.keyPresses += 1;
              }
              await page.keyboard.press("Enter");
              rec.keyPresses += 1;
              opened = true;
              break;
            }
          }
          if (!opened) {
            throw new Error(`Keyboard-only Tab traversal could not reach summary opener for ${extra.similarB.referenceNumber}`);
          }
          const dialog = page.getByRole("dialog").first();
          await dialog.waitFor({ state: "visible", timeout: 10_000 });
          await waitSettle(page);
          const titleText = await dialog.getByRole("heading").first().innerText().catch(() => "");
          const bodyText = await dialog.innerText();
          const idCheck = verifySummaryIdentity(extra.similarB, bodyText, titleText, [extra.similarA.referenceNumber]);
          rec.wrongRecordOpened = idCheck.wrongRecordOpened;
          rec.completed = idCheck.ok;
          rec.reason = idCheck.ok
            ? `Opened ${extra.similarB.referenceNumber} via keyboard only (0 clicks)`
            : `Keyboard identity mismatch: ${idCheck.missingFields.join(", ")}`;
          rec.url = page.url();
          rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task1-find-similar", v.width, v.variant);
          await page.screenshot({ path: rec.screenshot, fullPage: true });
          await page.keyboard.press("Escape");
          rec.keyPresses += 1;
          await dialog.waitFor({ state: "hidden", timeout: 8_000 }).catch(() => null);
        } else {
          await searchOrPaginateToSample(page, layout, extra.similarB.batchNumber, rec);
          const dialog = await openSampleSummary(page, layout, extra.similarB, rec);
          const titleText = await dialog.getByRole("heading").first().innerText().catch(() => "");
          const bodyText = await dialog.innerText();
          const idCheck = verifySummaryIdentity(extra.similarB, bodyText, titleText, [extra.similarA.referenceNumber]);
          rec.wrongRecordOpened = idCheck.wrongRecordOpened;
          rec.completed = idCheck.ok;
          rec.reason = idCheck.ok
            ? `Opened ${extra.similarB.referenceNumber} (${v.variant})`
            : `Mismatch (${v.variant}): ${idCheck.missingFields.join(", ")}`;
          rec.url = page.url();
          rec.axeViolations = await runAxe(page, axeSource);
          rec.screenshot = shotPath(outDir, roleSpec.key, layout, "task1-find-similar", v.width, v.variant);
          await page.screenshot({ path: rec.screenshot, fullPage: true });
          await closeSummaryDialog(page, dialog, rec);
        }
      } catch (err) {
        rec.completed = false;
        rec.unreachableControl = true;
        rec.reason = err.message;
        await captureFailureEvidence(page, rec, outDir, roleSpec.key, layout, "task1-find-similar", v.width, v.variant);
      } finally {
        rec.consoleErrors = trackers.consoleErrors;
        rec.failedRequests = trackers.failedRequests;
        logTask(rec);
        await context.close();
        if (v.lang === "ar") {
          await apiRequest(apiUrl, "PUT", "/me/ui-state/language", { token: roleToken, body: { value: "en" } }).catch(() => null);
        }
      }
      results.push(rec);
    }
  }

  return results;
}

/**
 * Verifies the GMP review requirement: a single-laboratory user (FP only) must NOT see
 * the other laboratory's (MICRO) reviewer, comment, or decision anywhere in the pilot,
 * History included.
 */
async function runSingleLabIsolationCheck({ browser, envState, extra, outDir }) {
  const rec = baseRecord("fp_only", "pilot", "task4-single-lab-isolation", 1440, "single-lab");
  const details = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
  const page = await context.newPage();
  const trackers = attachTrackers(page);

  const forbiddenPeopleAndComments = [
    MICRO_ONLY_REVIEW_COMMENT,
    MICRO_ONLY_APPROVE_COMMENT,
    "Test Reviewer 1",
    "Test Section Head 1",
    "test_reviewer1",
    "test_sectionhead1"
  ];

  try {
    await loginViaRealPage(page, envState.viteUrl, extra.fpOnlyUser.username, extra.fpOnlyUser.password);
    await page.goto(`${envState.viteUrl}/receiving/pilot`, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await waitSettle(page);
    await searchOrPaginateToSample(page, "pilot", extra.dualSample.referenceNumber, rec);
    const registerText = await page.getByRole("main").innerText();

    const dialog = await openSampleSummary(page, "pilot", extra.dualSample, rec);
    const dialogText = await dialog.innerText();
    const historyText = await dialog.locator("#pilot-history").innerText().catch(() => "");
    const signaturesText = await dialog.locator("#pilot-signatures").innerText().catch(() => "");

    const isoCheck = checkSingleLabIsolation({
      registerText,
      dialogText,
      historyText,
      signaturesText,
      hiddenLabNames: [extra.microSection.sectionName],
      forbiddenPeopleAndComments
    });
    if (isoCheck.leaked) {
      details.push(...isoCheck.details);
    }

    // Also inspect what the API returned for this single-lab user to distinguish server vs UI
    const apiForFpOnly = await apiRequest(
      envState.apiUrl,
      "GET",
      `/samples/${extra.dualSample.id}/summary`,
      { token: extra.fpOnlyUser.token }
    );
    const apiText = JSON.stringify(apiForFpOnly);
    const apiHasComment =
      apiText.includes(MICRO_ONLY_REVIEW_COMMENT) || apiText.includes(MICRO_ONLY_APPROVE_COMMENT);

    rec.url = page.url();
    rec.completed = details.length === 0;
    rec.serverTextMissingOrAltered = details.length > 0;
    rec.reason = rec.completed
      ? `No MICRO reviewer/comment/decision leaked in pilot (only labelled lab status badge allowed; apiAllSectionsVisible=${apiForFpOnly.allSectionsVisible}, apiContainsComment=${apiHasComment})`
      : `${details.join(" | ")} (apiAllSectionsVisible=${apiForFpOnly.allSectionsVisible}, apiContainsComment=${apiHasComment})`;
    rec.screenshot = shotPath(outDir, "fp_only", "pilot", "task4-single-lab-isolation", 1440, "single-lab");
    await page.screenshot({ path: rec.screenshot, fullPage: true });
    await closeSummaryDialog(page, dialog, rec);
  } catch (err) {
    rec.completed = false;
    rec.unreachableControl = true;
    rec.reason = err.message;
    details.push(err.message);
    await captureFailureEvidence(page, rec, outDir, "fp_only", "pilot", "task4-single-lab-isolation", 1440, "single-lab");
  } finally {
    rec.consoleErrors = trackers.consoleErrors;
    rec.failedRequests = trackers.failedRequests;
    logTask(rec);
    await context.close();
  }

  return { record: rec, leaked: details.length > 0, details };
}

async function main() {
  const args = parseCompareArgs(process.argv.slice(2));
  const outDir = assertOutDirOutsideRepo(args.out, REPO_ROOT);
  const envDir = path.join(outDir, "env");
  fs.mkdirSync(outDir, { recursive: true });

  let envStarted = false;
  let browser = null;
  let envState;

  const teardownAll = async () => {
    if (browser) {
      await browser.close().catch(() => {});
      browser = null;
    }
    if (envStarted && !args.keepEnv) {
      envStarted = false;
      const td = await teardownEnv({ outDir: envDir });
      return td;
    }
    return null;
  };

  let signalHandled = false;
  const onSignal = (sig) => {
    if (signalHandled) return;
    signalHandled = true;
    void teardownAll().finally(() => process.exit(sig === "SIGINT" ? 130 : 143));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    envState = await startEnv({
      outDir: envDir,
      apiDll: args.apiDll || undefined
    });
    envStarted = true;

    await seedEnvironment({ outDir: envDir });
    const extra = await seedComparisonExtras(envState);

    const browserPath = resolveBrowserExecutable(args.browser);
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: true,
      args: ["--no-first-run", "--disable-extensions", "--disable-background-networking"]
    });

    const axeSource = fs.readFileSync(AXE_SOURCE_PATH, "utf8");
    const rolesToRun = args.roles
      ? TARGET_ROLES.filter((r) => args.roles.includes(r.key) || args.roles.includes(r.username))
      : TARGET_ROLES;

    const allResults = [];
    const roleOrder = [];

    for (let i = 0; i < rolesToRun.length; i++) {
      const roleSpec = rolesToRun[i];
      const order = buildRoleOrder(i);
      roleOrder.push({ username: roleSpec.username, role: roleSpec.roleType, order });
      const roleResults = await runSingleRoleComparison({
        browser,
        envState,
        extra,
        roleSpec,
        layoutOrder: order,
        outDir,
        axeSource,
        widths: args.widths ?? [1440, 768],
        taskFilter: args.tasks,
        skipVariants: args.skipVariants
      });
      allResults.push(...roleResults);
    }

    const singleLab =
      !args.tasks || args.tasks.some((t) => "task4-single-lab-isolation".includes(t))
        ? await runSingleLabIsolationCheck({ browser, envState, extra, outDir })
        : { record: null, leaked: false, details: [] };
    if (singleLab.record) allResults.push(singleLab.record);

    // Compute new serious/critical axe violations introduced by pilot vs current layout
    const currentAxeByKey = new Map();
    for (const r of allResults) {
      if (r.layout === "current") {
        currentAxeByKey.set(`${r.role}|${r.task}|${r.width}|${r.variant ?? "default"}`, r.axeViolations);
      }
    }
    const newSeriousAxe = [];
    for (const r of allResults) {
      if (r.layout !== "pilot" || !r.axeViolations?.length) continue;
      const cur = currentAxeByKey.get(`${r.role}|${r.task}|${r.width}|${r.variant ?? "default"}`) ?? [];
      const diff = diffSeriousCriticalAxe(cur, r.axeViolations);
      if (diff.length > 0) {
        newSeriousAxe.push({ role: r.role, task: r.task, width: r.width, variant: r.variant, violations: diff });
      }
    }

    const stopCriteria = evaluateStopCriteria(allResults, {
      singleLabLeak: { leaked: singleLab.leaked, details: singleLab.details },
      newSeriousAxe
    });

    const tdResult = await teardownAll();

    const report = {
      generatedAt: new Date().toISOString(),
      runLabel: args.runLabel,
      dbName: envState.dbName,
      dbDropped: Boolean(tdResult?.dbDropped),
      browserPath,
      roleOrder,
      users: extra.userPermissionReport,
      extraUsers: extra.extraUsers,
      seeded: {
        totalSamples: extra.totalSamples,
        similarA: extra.similarA,
        similarB: extra.similarB,
        dualSample: extra.dualSample,
        sodSample: extra.sodSample,
        retestOrigin: extra.retestOrigin,
        retestChildren: extra.retestChildren,
        voidSample: extra.voidSample,
        oosSample: extra.oosSample,
        approvedSample: extra.approvedSample
      },
      notTestable: extra.notTestable,
      stopCriteria,
      newSeriousAxe,
      results: allResults
    };

    const jsonPath = path.join(outDir, "results.json");
    const mdPath = path.join(outDir, "results.md");
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
    fs.writeFileSync(mdPath, renderResultsMarkdown(report), "utf8");

    console.log(
      JSON.stringify(
        {
          outDir,
          dbName: report.dbName,
          dbDropped: report.dbDropped,
          totalSamples: extra.totalSamples,
          tasksRecorded: allResults.length,
          stopCriteriaPassed: stopCriteria.passed,
          failedCriteria: stopCriteria.criteria.filter((c) => !c.passed).map((c) => c.id),
          resultsJson: jsonPath,
          resultsMd: mdPath
        },
        null,
        2
      )
    );

    process.exitCode = stopCriteria.passed ? 0 : 1;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await teardownAll().catch((err) => {
      console.error("Teardown error:", err instanceof Error ? err.message : String(err));
    });
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
