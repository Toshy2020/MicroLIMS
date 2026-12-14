import fs from "node:fs";
import path from "node:path";
import { isRelative, manualSources, markdownLink } from "./build-manual.mjs";

export function checkManual(documentsDir, warn = console.warn) {
  const errors = [];
  const pictures = path.resolve(documentsDir, "Screenshots");
  const used = new Set();
  for (const file of manualSources(documentsDir)) {
    let task;
    const closeTask = () => {
      if (task && !task.hasReference) errors.push(file + ":" + task.line + " role task has no reference link");
      task = undefined;
    };
    fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
      if (path.basename(path.dirname(file)) === "roles" && /^#{1,3}\s/.test(line)) {
        closeTask();
        if (line.startsWith("### ")) task = { line: index + 1, hasReference: false };
      }
      for (const [, image, , url] of line.matchAll(markdownLink)) {
        if (!isRelative(url)) continue;
        const target = path.resolve(path.dirname(file), decodeURIComponent(url.split(/[?#]/)[0]));
        if ((image || /\.md$/i.test(target)) && (!fs.existsSync(target) || !fs.statSync(target).isFile())) {
          errors.push(file + ":" + (index + 1) + " missing " + (image ? "image" : "markdown") + " file " + url);
        }
        if (image && path.dirname(target) === pictures) used.add(path.basename(target));
        if (task && !image && path.dirname(target) === path.resolve(documentsDir, "UserManual/reference") &&
            /\.md$/i.test(target)) task.hasReference = true;
      }
    });
    closeTask();
  }
  const shotList = path.join(pictures, "shots.json");
  if (fs.existsSync(shotList)) {
    for (const shot of JSON.parse(fs.readFileSync(shotList, "utf8")).shots) used.add(shot.file);
  }
  if (fs.existsSync(pictures)) {
    for (const picture of fs.readdirSync(pictures).sort()) {
      if (/\.png$/i.test(picture) && !used.has(picture)) warn("Unused manual picture: " + picture);
    }
  }
  return errors;
}

const notice = "Template. Not an approved procedure until completed and approved by the site.";
const headings = ["Purpose", "Scope", "Responsibilities", "Definitions", "Procedure", "Records", "References", "Change history"];
const settingsFile = "backend/MicroLIMS.Application/Services/SystemSettings/SystemSettingDefinitions.cs";
const integerSetting = (key) => new RegExp(
  "new\\(SystemSettingKeys\\." + key + ',\\s*\\w+,\\s*SystemSettingValueType.Integer,\\s*"(\\d+)"',
);
const definitions = [
  ["Password minimum length", "backend/MicroLIMS.Shared/Validation/PasswordPolicy.cs", /\bconst int MinimumLength\s*=\s*(\d+)\s*;/],
  ["security.password.minimumLength", settingsFile, integerSetting("PasswordMinimumLength")],
  ["LockoutDurationMinutes", settingsFile, integerSetting("LockoutDurationMinutes"), "security.lockout.durationMinutes"],
  ["LockoutMaxFailedAttempts", settingsFile, integerSetting("LockoutMaxFailedAttempts"), "security.lockout.maxFailedAttempts"],
  ["Idle timeout", "frontend/src/hooks/useIdleTimeout.ts", /\bconst IDLE_TIMEOUT_MS\s*=\s*(\d+)\s*\*\s*60\s*\*\s*1000\s*;/],
];

export function checkSopTemplates(documentsDir, repoRoot) {
  const root = path.join(documentsDir, "SOP/templates");
  const errors = [];
  if (!fs.existsSync(root)) return errors;
  for (const name of fs.readdirSync(root).filter((file) => /^SOP-TPL-\d+-.+\.md$/.test(file)).sort()) {
    const lines = fs.readFileSync(path.join(root, name), "utf8").split(/\r?\n/);
    if (lines[0] !== notice) errors.push(name + ":1 missing required template notice");
    let previous = -1;
    headings.forEach((title, i) => {
      const expected = "## " + (i + 1) + ". " + title;
      const index = lines.indexOf(expected);
      if (index <= previous) errors.push(name + ":" + (index < 0 ? 1 : index + 1) + " missing or out-of-order heading " + expected);
      previous = Math.max(previous, index);
    });
    for (const [index, line] of lines.entries()) {
      if (!/\bcurrent default\b/i.test(line)) continue;
      const declaration = /^(.*?)\s+—\s+current default\s+(\d+)(?:\s+[^—]+?)?\s+—\s+confirm\s*$/i.exec(line);
      const location = name + ":" + (index + 1);
      if (!declaration) {
        errors.push(location + " malformed current default declaration");
        continue;
      }
      const label = declaration[1].trim().replace(/^[-*]\s+/, "").replaceAll("`", "");
      const definition = definitions.find(([key, , , alias]) => label === key || label === alias);
      if (!definition) {
        errors.push(location + " unknown current default: " + label);
        continue;
      }
      const [, file, pattern] = definition;
      const code = path.join(repoRoot, file);
      const expected = fs.existsSync(code) ? pattern.exec(fs.readFileSync(code, "utf8"))?.[1] : undefined;
      const stated = declaration[2];
      if (expected === undefined) errors.push(location + " default pattern for " + label + " not found in " + file);
      else if (stated !== expected) errors.push(location + " " + label + " says " + stated + ", code says " + expected);
    }
  }
  return errors;
}
