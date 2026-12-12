import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const workflow = fs.readFileSync(
  new URL("../.github/workflows/publish-npm.yml", import.meta.url),
  "utf8"
);

function eventPaths(eventName) {
  const eventMatch = workflow.match(
    new RegExp(`^  ${eventName}:\\n(?:    .+\\n)+`, "m")
  );
  assert.ok(eventMatch, `${eventName} trigger is missing`);
  const pathsMatch = eventMatch[0].match(/^    paths:\n((?:      - .+\n)+)/m);
  assert.ok(pathsMatch, `${eventName} trigger has no paths filter`);
  return pathsMatch[1]
    .trimEnd()
    .split("\n")
    .map((line) => line.replace(/^      - /, ""));
}

test("lockfile-only dependency updates run the publish verification gate", () => {
  for (const eventName of ["pull_request", "push"]) {
    assert.ok(
      eventPaths(eventName).includes("package-lock.json"),
      `${eventName} paths must include package-lock.json`
    );
  }
});
