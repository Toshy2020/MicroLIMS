import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildManual } from "./build-manual.mjs";
import { checkManual, checkSopTemplates } from "./check-documents.mjs";

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "microlims-manual-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  return root;
}

const chapter = "UserManual/reference/01-example.md";

test("image_link_without_file_fails", (t) => {
  assert.match(checkManual(fixture(t, { [chapter]: "![Example](../../Screenshots/missing.png)" }))[0], /missing image file.*missing\.png/);
});
test("broken_relative_link_fails", (t) => {
  assert.match(checkManual(fixture(t, { [chapter]: "[Example](02-missing.md#example)" }))[0], /missing markdown file.*02-missing\.md/);
});
test("role_task_without_reference_link_fails", (t) => {
  const root = fixture(t, { "UserManual/roles/analyst.md": "### First task\n### Second task\n[Example](../reference/01-example.md)", [chapter]: "Example" });
  const errors = checkManual(root);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /analyst\.md:1 role task has no reference link/);
});
test("placeholder_screenshot_marker_is_allowed", (t) => {
  assert.deepEqual(checkManual(fixture(t, { [chapter]: "[SCREENSHOT SS-051]" })), []);
});
test("build_manual_is_stable", (t) => {
  const root = fixture(t, {
    "UserManual/reference/02-example.md": "Second chapter",
    "UserManual/roles/section-head.md": "Section Head",
    "UserManual/README.md": "Intro",
    "UserManual/roles/reviewer.md": "Reviewer",
    [chapter]: "![Example](../../Screenshots/ss-051-sign-in.png)",
  });
  const actual = buildManual(root);
  assert.equal(actual, buildManual(root));
  assert.match(actual, /Intro[\s\S]*Reviewer[\s\S]*Section Head[\s\S]*\(\.\.\/Screenshots\/ss-051-sign-in\.png\)[\s\S]*Second chapter/);
});

const notice = "Template. Not an approved procedure until completed and approved by the site.";
const headings = ["Purpose", "Scope", "Responsibilities", "Definitions", "Procedure", "Records", "References", "Change history"]
  .map((heading, i) => "## " + (i + 1) + ". " + heading).join("\n");
function checkTemplate(t, text, settings = "", sources = {}) {
  const root = fixture(t, {
    "SOP/templates/SOP-TPL-01-example.md": text,
    "backend/MicroLIMS.Application/Services/SystemSettings/SystemSettingDefinitions.cs": settings,
    ...sources,
  });
  return checkSopTemplates(root, root);
}
test("template_without_notice_line_fails", (t) => {
  assert.match(checkTemplate(t, headings)[0], /missing required template notice/);
});
test("template_missing_heading_fails", (t) => {
  assert.match(checkTemplate(t, notice + "\n" + headings.replace("## 3. Responsibilities", ""))[0], /missing or out-of-order heading ## 3/);
});
test("template_defaults_match_code", (t) => {
  const errors = checkTemplate(t, notice + "\n" + headings + "\nLockoutDurationMinutes — current default 30 — confirm\nLockoutMaxFailedAttempts — current default 5 — confirm", [
    'new(SystemSettingKeys.LockoutDurationMinutes, SecurityCategory, SystemSettingValueType.Integer, "15",',
    'new(SystemSettingKeys.LockoutMaxFailedAttempts, SecurityCategory, SystemSettingValueType.Integer, "5",',
  ].join("\n"));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /LockoutDurationMinutes says 30, code says 15/);
});
test("default_pattern_not_found_in_code_fails", (t) => {
  assert.match(checkTemplate(t, notice + "\n" + headings + "\nLockoutDurationMinutes — current default 15 — confirm")[0], /default pattern.*not found/);
});

test("template_out_of_order_heading_fails", (t) => {
  const swapped = headings.replace("## 2. Scope\n## 3. Responsibilities", "## 3. Responsibilities\n## 2. Scope");
  assert.match(checkTemplate(t, notice + "\n" + swapped)[0], /SOP-TPL-01-example\.md:3 .*out-of-order heading/);
});

test("template_runtime_setting_keys_match_source_defaults", (t) => {
  const settings = [
    'new(SystemSettingKeys.PasswordMinimumLength, SecurityCategory, SystemSettingValueType.Integer, "9",',
    'new(SystemSettingKeys.LockoutDurationMinutes, SecurityCategory, SystemSettingValueType.Integer, "15",',
    'new(SystemSettingKeys.LockoutMaxFailedAttempts, SecurityCategory, SystemSettingValueType.Integer, "5",',
  ].join("\n");
  const declarations = [
    "security.password.minimumLength — current default 9 characters — confirm",
    "security.lockout.durationMinutes — current default 15 minutes — confirm",
    "security.lockout.maxFailedAttempts — current default 5 attempts — confirm",
    "Idle timeout — current default 20 minutes — confirm",
  ];
  const sources = {
    "backend/MicroLIMS.Shared/Validation/PasswordPolicy.cs": "public const int MinimumLength = 8;",
    "frontend/src/hooks/useIdleTimeout.ts": "const IDLE_TIMEOUT_MS = 20 * 60 * 1000;",
  };
  const check = (lines) => checkTemplate(t, [notice, headings, ...lines].join("\n"), settings, sources);
  assert.deepEqual(check(declarations), []);
  const errors = check(declarations.map((line) => line.replace("default 9", "default 8").replace("default 20", "default 19")));
  assert.equal(errors.length, 2);
  assert.match(errors[0], /security\.password\.minimumLength says 8, code says 9/);
  assert.match(errors[1], /Idle timeout says 19, code says 20/);
});

test("template_password_policy_fallback_matches_constant", (t) => {
  const sources = {
    "backend/MicroLIMS.Shared/Validation/PasswordPolicy.cs": "public const int MinimumLength = 8;",
  };
  const check = (value) => checkTemplate(t, [notice, headings, "Password minimum length — current default " + value + " — confirm"].join("\n"), "", sources);
  assert.deepEqual(check(8), []);
  assert.match(check(9)[0], /Password minimum length says 9, code says 8/);
});

test("template_default_must_use_a_known_setting", (t) => {
  assert.match(checkTemplate(t, [notice, headings, "security.unknown — current default 8 — confirm"].join("\n"))[0],
    /unknown current default.*security\.unknown/);
});

test("template_default_must_use_the_confirm_format", (t) => {
  assert.match(checkTemplate(t, [notice, headings, "LockoutDurationMinutes — current default 15"].join("\n"))[0],
    /example\.md:10 malformed current default declaration/);
});
