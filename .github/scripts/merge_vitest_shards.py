#!/usr/bin/env python3
"""Join the JUnit reports of the parallel Vitest jobs into one report.

CI runs the frontend suite as several shards, one job each. A shard that was
never started, or a file that no shard picked up, would leave every remaining
job green. So this also compares the reports with the test files in the
repository, and fails unless every file ran in exactly one shard.

Usage: merge_vitest_shards.py <frontend dir> <output.xml> <shard.xml>...
"""

import os
import re
import sys
import xml.etree.ElementTree as ElementTree
from collections import Counter

# Vitest's default "include", with its default exclusion of node_modules.
TEST_FILE = re.compile(r"\.(test|spec)\.[cm]?[jt]sx?$")
TOTALS = ("tests", "failures", "errors")


def test_files(frontend):
    found = set()
    for folder, folders, files in os.walk(frontend):
        folders[:] = [f for f in folders if f != "node_modules" and not f.startswith(".")]
        found.update(
            os.path.relpath(os.path.join(folder, f), frontend).replace(os.sep, "/")
            for f in files if TEST_FILE.search(f)
        )
    return found


def main(argv):
    if len(argv) < 4:
        raise SystemExit("usage: merge_vitest_shards.py <frontend dir> <output.xml> <shard.xml>...")
    frontend, output, shards = argv[1], argv[2], argv[3:]

    roots = [ElementTree.parse(path).getroot() for path in shards]
    merged = ElementTree.Element("testsuites", {"name": "vitest tests"})
    for total in TOTALS:
        merged.set(total, str(sum(int(root.get(total, 0)) for root in roots)))
    merged.set("time", str(sum(float(root.get("time", 0)) for root in roots)))
    for path, root in zip(shards, roots):
        print(f"{path}: {len(root)} files, {root.get('tests')} tests")
        merged.extend(root)

    ran = Counter(suite.get("name").replace("\\", "/") for suite in merged)
    expected = test_files(frontend)
    problems = [f"{f} was not run by any shard" for f in sorted(expected - ran.keys())]
    problems += [f"{f} is reported but is not a test file in the repository" for f in sorted(ran.keys() - expected)]
    problems += [f"{f} ran in {n} shards" for f, n in sorted(ran.items()) if n > 1]
    if problems:
        for problem in problems:
            print(f"::error::{problem}")
        return 1

    os.makedirs(os.path.dirname(output) or ".", exist_ok=True)
    ElementTree.ElementTree(merged).write(output, encoding="UTF-8", xml_declaration=True)
    print(f"OK: {len(ran)} test files, {merged.get('tests')} tests, each file in exactly one shard.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
