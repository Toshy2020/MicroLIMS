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
        physchemArea: "FinishedProduct",
        cleaningGroup: "OtherTest"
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
  const qualOrder = (sample3Orders?.assignedTests ?? sample3Orders?.testOrders ?? []).find(
    (o) => o.testCode === qualTest.code
  );
  if (!qualOrder) {
    throw new Error(`Sample ${sampleAwaitingReview.id} has no test order for ${qualTest.code}.`);
  }
  await apiRequest(
    apiUrl,
    "POST",
    `/test-workflow/${qualOrder.testOrderId ?? qualOrder.id}/record-qualitative-result`,
    {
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
    }
  );
  seededSamples.push({
    id: sampleAwaitingReview.id,
    referenceNumber: sampleAwaitingReview.referenceNumber,
    targetState: "AwaitingReview"
  });

  // Sample 4: Approved (analyst -> reviewer -> sectionhead, distinct SoD signers)
  const reviewerToken = userTokens.get("reviewer");
  const reviewerPassword = creds.users.reviewer.password;
  const sectionHeadPassword = creds.users.sectionhead.password;
  const qaToken = userTokens.get("qa");

  const sampleApproved = await apiRequest(apiUrl, "POST", "/samples", {
    token: sectionHeadToken,
    body: {
      itemId: fakeItem.id,
      causeOfTestingId: routineCause.id,
      sampleQuantity: "10 tablets",
      sampledBy: "Test Sampler 1",
      batchNumber: "FAKE-LOT-004",
      controlNumber: "FAKE-CTL-004",
      mfgDate: new Date(Date.now() - 10 * 86400_000).toISOString(),
      expDate: new Date(Date.now() + 365 * 86400_000).toISOString(),
      productionStage: productionStageName,
      targetSectionIds: fpTargetSections
    }
  });
  await apiRequest(apiUrl, "PUT", `/samples/${sampleApproved.id}/assign-analyst`, {
    token: sectionHeadToken,
    body: {
      analystUserId: creds.users.analyst.userId,
      reason: "Assign fake sample for approved print baseline"
    }
  });

  const sample4Orders = await apiRequest(apiUrl, "GET", `/testorders/${sampleApproved.id}`, { token: analystToken });
  const approvedQualOrder = (sample4Orders?.assignedTests ?? sample4Orders?.testOrders ?? []).find(
    (o) => o.testCode === qualTest.code
  );
  if (!approvedQualOrder) {
    throw new Error(`Sample ${sampleApproved.id} has no test order for ${qualTest.code}.`);
  }
  await apiRequest(
    apiUrl,
    "POST",
    `/test-workflow/${approvedQualOrder.testOrderId ?? approvedQualOrder.id}/record-qualitative-result`,
    {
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
        comment: "Fake result seeded via API for approved print baseline"
      }
    }
  );

  if (fpSection) {
    const exceptions = await apiRequest(
      apiUrl,
      "GET",
      `/samples/${sampleApproved.id}/review/exceptions?sectionId=${fpSection.sectionId}`,
      { token: reviewerToken }
    );
    const exceptionItems = Array.isArray(exceptions?.items) ? exceptions.items : [];
    for (const item of exceptionItems) {
      if (item?.key && !item.seen) {
        await apiRequest(
          apiUrl,
          "PUT",
          `/samples/${sampleApproved.id}/review/exceptions/${encodeURIComponent(item.key)}/tick`,
          {
            token: reviewerToken,
            body: {
              sectionId: fpSection.sectionId,
              seen: true,
              comment: "Reviewed exception for print baseline"
            }
          }
        );
      }
    }
  }

  await apiRequest(apiUrl, "POST", `/samples/${sampleApproved.id}/review/complete`, {
    token: reviewerToken,
    body: {
      password: reviewerPassword,
      comment: "Technical review completed for print baseline",
      sectionId: fpSection?.sectionId ?? null,
      retentionQuantity: 50,
      retentionQuantityUnit: "g"
    }
  });

  await apiRequest(apiUrl, "POST", `/samples/${sampleApproved.id}/approval/decide`, {
    token: sectionHeadToken,
    body: {
      password: sectionHeadPassword,
      decision: "Approve",
      comment: "Approved for print baseline",
      certificateRemarks: "Conforms to fake tablet product specification.",
      sectionId: fpSection?.sectionId ?? null
    }
  });

  const approvedSampleSummary = await apiRequest(
    apiUrl,
    "GET",
    `/samples/${sampleApproved.id}/summary`,
    { token: qaToken }
  );
  if (approvedSampleSummary?.status !== "Approved") {
    throw new Error(`Expected approved sample ${sampleApproved.id} status "Approved", got "${approvedSampleSummary?.status}".`);
  }
  const sampleSigners = (approvedSampleSummary.signatures ?? []).map((sig) => ({
    username: sig.username,
    role: sig.role,
    meaning: sig.meaning
  }));
  if (sampleSigners.length < 2) {
    throw new Error(`Expected at least 2 signatures on approved sample ${sampleApproved.id}, got ${sampleSigners.length}.`);
  }
  const analystUsername = creds.users.analyst.username;
  const reviewSigner = sampleSigners.find((s) => /review/i.test(String(s.meaning)));
  const approveSigner = sampleSigners.find((s) => /approv/i.test(String(s.meaning)));
  if (!reviewSigner?.username || !approveSigner?.username) {
    throw new Error(
      `Expected reviewer and approver signature usernames on approved sample ${sampleApproved.id}, got ${JSON.stringify(sampleSigners)}.`
    );
  }
  if (new Set([analystUsername, reviewSigner.username, approveSigner.username]).size !== 3) {
    throw new Error(
      `SoD check failed on approved sample ${sampleApproved.id}: analyst="${analystUsername}", reviewer="${reviewSigner.username}", approver="${approveSigner.username}" must all be distinct.`
    );
  }
  const allSampleSignerUsernames = sampleSigners.map((s) => s.username).filter(Boolean);
  if (new Set(allSampleSignerUsernames).size !== sampleSigners.length) {
    throw new Error(
      `Expected distinct signer usernames on approved sample ${sampleApproved.id}, got ${JSON.stringify(sampleSigners)}.`
    );
  }

  seededSamples.push({
    id: sampleApproved.id,
    referenceNumber: sampleApproved.referenceNumber,
    targetState: "Approved"
  });

  // 5. Create and approve a fake cryovial batch (prepared by analyst, approved by sectionhead).
  if (!microSection) {
    throw new Error("MICRO laboratory section not found in /api/org/sections.");
  }

  let organisms = await apiRequest(apiUrl, "GET", "/masterdata/organisms", { token: sectionHeadToken });
  let organism = Array.isArray(organisms) && organisms.length > 0 ? organisms[0] : null;
  if (!organism) {
    organism = await apiRequest(apiUrl, "POST", "/masterdata/organisms", {
      token: sectionHeadToken,
      body: {
        scientificName: "Fake Test Organism",
        atccNumber: "0001",
        commonName: "Fake Organism 1",
        description: "Fake organism seeded for cryovial print baseline"
      }
    });
  }

  let refOrganisms = await apiRequest(
    apiUrl,
    "GET",
    "/masterdata/reference-organisms?activeOnly=true",
    { token: sectionHeadToken }
  );
  let refOrganism = Array.isArray(refOrganisms) && refOrganisms.length > 0 ? refOrganisms[0] : null;
  if (!refOrganism) {
    refOrganism = await apiRequest(apiUrl, "POST", "/masterdata/reference-organisms", {
      token: sectionHeadToken,
      body: {
        code: "ORG-FAKE-01",
        organismId: organism.id,
        cultureCollection: "ATCC",
        strainNumber: "0001",
        ownerSectionId: microSection.sectionId
      }
    });
  }

  const lyoMaterial = await apiRequest(apiUrl, "POST", "/inventory/materials", {
    token: analystToken,
    body: {
      materialType: "LyophilizedMicroorganism",
      materialName: refOrganism.name || "Fake Reference Strain",
      manufacturerName: "Fake Bio",
      batchNumber: "FAKE-LYO-001",
      receivingDate: new Date(Date.now() - 2 * 86400_000).toISOString(),
      expiryDate: new Date(Date.now() + 365 * 86400_000).toISOString(),
      code: refOrganism.code,
      location: "Freezer -20C",
      quantityReceived: 10,
      unit: "Disc",
      referenceOrganismId: refOrganism.id,
      sectionId: microSection.sectionId
    }
  });

  // Upload a valid fake COA PDF for the lyophilized organism lot (required before cryovial preparation).
  const fakeCoaPdf = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n%%EOF\n",
    "latin1"
  );
  const coaForm = new FormData();
  coaForm.append("file", new Blob([fakeCoaPdf], { type: "application/pdf" }), "fake-lyo-coa.pdf");
  coaForm.append("documentType", "COA");
  const coaUploadRes = await fetch(`${apiUrl}/api/inventory/materials/${lyoMaterial.id}/documents`, {
    method: "POST",
    headers: { Authorization: `Bearer ${analystToken}`, Accept: "application/json" },
    body: coaForm
  });
  const coaUploadText = await coaUploadRes.text();
  let coaUploadJson;
  try {
    coaUploadJson = coaUploadText ? JSON.parse(coaUploadText) : null;
  } catch {
    coaUploadJson = { raw: coaUploadText };
  }
  if (!coaUploadRes.ok || coaUploadJson?.success === false) {
    throw new Error(
      `POST /api/inventory/materials/${lyoMaterial.id}/documents failed (${coaUploadRes.status}): ${coaUploadJson?.message || coaUploadText}`
    );
  }

  const releasedMediaList = await apiRequest(apiUrl, "GET", "/media/released", { token: analystToken });
  const releasedMedia = Array.isArray(releasedMediaList) ? releasedMediaList[0] : null;
  if (!releasedMedia) {
    throw new Error("No released media lot available in /api/media/released for cryovial identity confirmation.");
  }

  const incubators = await apiRequest(
    apiUrl,
    "GET",
    "/masterdata/equipment?type=Incubator",
    { token: analystToken }
  );
  const incubator = Array.isArray(incubators) ? incubators[0] : null;
  if (!incubator) {
    throw new Error("No Incubator equipment found in /api/masterdata/equipment?type=Incubator.");
  }

  const cryovial = await apiRequest(apiUrl, "POST", "/cryovials/prepare", {
    token: analystToken,
    body: {
      materialId: lyoMaterial.id,
      numberOfVialsPrepared: 5,
      expiryDate: new Date(Date.now() + 180 * 86400_000).toISOString(),
      storageCondition: "Freezer -20C",
      physicalCheckConfirmed: true,
      physicalCheckText: "Conforms to fake reference morphology",
      panel: [
        {
          mediaId: releasedMedia.id,
          incubatorEquipmentId: incubator.id,
          incubationStart: new Date(Date.now() - 48 * 3600_000).toISOString(),
          incubationEnd: new Date(Date.now() - 24 * 3600_000).toISOString(),
          observationText: "Typical fake colony growth observed"
        }
      ],
      discsUsed: 1
    }
  });

  await apiRequest(apiUrl, "POST", `/cryovials/${cryovial.id}/approve`, {
    token: sectionHeadToken,
    body: {
      approved: true,
      password: sectionHeadPassword,
      comment: "Cryovial batch approved for print baseline"
    }
  });

  const cryovialSummary = await apiRequest(
    apiUrl,
    "GET",
    `/cryovials/${cryovial.id}/summary`,
    { token: analystToken }
  );
  if (cryovialSummary?.approvalStatus !== "Approved") {
    throw new Error(`Expected approved cryovial ${cryovial.id} status "Approved", got "${cryovialSummary?.approvalStatus}".`);
  }
  const cryovialSigners = (cryovialSummary.signatures ?? []).map((sig) => ({
    username: sig.username,
    role: sig.role,
    meaning: sig.meaning
  }));
  if (cryovialSigners.length < 1) {
    throw new Error(`Expected at least 1 signature on approved cryovial ${cryovial.id}, got ${cryovialSigners.length}.`);
  }
  const cryovialPreparerUsername = creds.users.analyst.username;
  const cryovialApproverSigner =
    cryovialSigners.find((s) => /approv/i.test(String(s.meaning))) ?? cryovialSigners[cryovialSigners.length - 1];
  if (!cryovialApproverSigner?.username) {
    throw new Error(
      `Expected approver signature username on approved cryovial ${cryovial.id}, got ${JSON.stringify(cryovialSigners)}.`
    );
  }
  if (cryovialApproverSigner.username === cryovialPreparerUsername) {
    throw new Error(
      `SoD check failed on approved cryovial ${cryovial.id}: approver="${cryovialApproverSigner.username}" must differ from preparer="${cryovialPreparerUsername}".`
    );
  }
  if (
    !cryovialSummary.preparedByName ||
    !cryovialSummary.approvedByName ||
    cryovialSummary.preparedByName === cryovialSummary.approvedByName
  ) {
    throw new Error(
      `Expected distinct preparedByName and approvedByName on cryovial ${cryovial.id}, got prepared="${cryovialSummary.preparedByName}", approved="${cryovialSummary.approvedByName}".`
    );
  }

  // Media GPT evaluation release requires IncubationMinHours >= 1 (MediaIncubationConditionService.ValidateRange)
  // and UtcNow >= ExpectedReadingAt (MediaEvaluationEngine.RecordResultAsync), so a newly prepared lot cannot be
  // evaluated & released with signed records in a fast API seed run; the DbSeeder starter lot has no e-signature.
  const mediaSkippedReason =
    "Newly prepared media batch release requires >=1h (72h standard) elapsed incubation before RecordResult and release signing (MediaIncubationConditionService minH > 0 and MediaEvaluationEngine ExpectedReadingAt gate); DbSeeder bootstrap lot has no e-signature.";

  fs.writeFileSync(state.credentialsPath, JSON.stringify(creds, null, 2) + "\n", "utf8");

  const seedIds = {
    sampleId: sampleApproved.id,
    sampleReferenceNumber: sampleApproved.referenceNumber,
    sampleState: approvedSampleSummary.status,
    sampleSigners,
    cryovialId: cryovial.id,
    cryovialCode: cryovial.code,
    cryovialState: cryovialSummary.approvalStatus,
    cryovialSigners,
    mediaId: null,
    skipped: {
      mediaId: mediaSkippedReason
    }
  };
  fs.writeFileSync(path.join(outDir, "seed-ids.json"), JSON.stringify(seedIds, null, 2) + "\n", "utf8");

  const notSeeded = [
    "Microbiology count-entry and pathogen confirmatory chains (require 18-120 h incubation elapsed)",
    "Media GPT evaluation release with signed records (requires >=1 h / 72 h minimum reading window)",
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
    cryovials: [
      {
        id: cryovial.id,
        code: cryovial.code,
        approvalStatus: cryovialSummary.approvalStatus
      }
    ],
    seedIdsPath: path.join(outDir, "seed-ids.json"),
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
