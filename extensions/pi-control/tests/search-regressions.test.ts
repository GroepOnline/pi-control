import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AuxFinderPool } from "../search/aux-finders";
import { FilePickerFactory } from "../search/file-picker";
import registerSearch from "../search/index";
import { createMockContext, createMockPi } from "./helpers";

function setup(cwd = "/tmp/project") {
  const pi = createMockPi();
  pi.getFlag.mockImplementation((name: string) => {
    if (name === "fff-mode") return "tools-only";
    if (name === "fff-enable-home-scan") return false;
  });
  registerSearch(pi);
  const ctx = createMockContext({ cwd });
  return {
    pi,
    ctx,
    start: () => pi._emit("session_start", {}, ctx),
    run: (name: string, params: Record<string, unknown>) =>
      pi._tools.find((tool: { name: string }) => tool.name === name).execute("test", params),
  };
}

function mockFinder() {
  const grepPage = {
    ok: true as const,
    value: { items: [], totalMatched: 2, totalFiles: 2, nextCursor: {} },
  };
  return {
    isDestroyed: false,
    destroy: vi.fn(),
    grep: vi.fn().mockReturnValue(grepPage),
    multiGrep: vi.fn().mockReturnValue(grepPage),
    fileSearch: vi.fn().mockReturnValue({
      ok: true,
      value: { items: [], scores: [], totalMatched: 0, totalFiles: 0 },
    }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("discards a primary finder that finishes creation after shutdown", async () => {
  const finder = mockFinder();
  const ready = Promise.withResolvers<any>();
  const create = vi.spyOn(FilePickerFactory.prototype, "create").mockReturnValue(ready.promise);
  const { pi, start } = setup();

  const started = start();
  expect(create).toHaveBeenCalledOnce();
  await pi._emit("session_shutdown", {});
  ready.resolve(finder);
  await started;

  expect(finder.destroy).toHaveBeenCalledOnce();
});

it("rejects in-flight and queued auxiliary creations when the pool is destroyed", async () => {
  const finder = mockFinder();
  const ready = Promise.withResolvers<any>();
  const create = vi.fn().mockReturnValue(ready.promise);
  const pool = new AuxFinderPool({ enableFsRootScanning: false, pickers: { create } as any });

  const running = pool.acquire("/tmp/aux-one");
  const queued = pool.acquire("/tmp/aux-two");
  const settled = Promise.allSettled([running, queued]);
  await Promise.resolve();
  expect(create).toHaveBeenCalledOnce();
  pool.destroy();
  ready.resolve(finder);

  expect((await settled).map((result) => result.status)).toEqual(["rejected", "rejected"]);
  expect(create).toHaveBeenCalledOnce();
  expect(finder.destroy).toHaveBeenCalledOnce();
  expect(pool.size()).toBe(0);
});

it.each([
  ["/tmp/project", "../project/src", "src/ needle"],
  [homedir(), "~/src", "src/ needle"],
  [homedir(), "~", "needle"],
])("uses workspace-relative queries from %s for %s", async (cwd, path, query) => {
  const finder = mockFinder();
  vi.spyOn(FilePickerFactory.prototype, "create").mockResolvedValue(finder as any);
  const { start, run } = setup(cwd);
  await start();
  await run("ffgrep", { pattern: "needle", path });
  await run("fffind", { pattern: "needle", path });
  expect(finder.grep).toHaveBeenCalledWith(query, expect.anything());
  expect(finder.fileSearch).toHaveBeenCalledWith(query, expect.anything());
});

it("continues external grep on its original root and rejects an evicted cursor", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-control-search-"));
  try {
    const cwd = join(dir, "workspace");
    const externalRoot = join(dir, "external");
    mkdirSync(externalRoot);
    const workspace = mockFinder();
    const external = mockFinder();
    const create = vi.spyOn(FilePickerFactory.prototype, "create").mockImplementation(
      async ({ basePath }) => (basePath === externalRoot ? external : workspace) as any,
    );
    const { start, run } = setup(cwd);
    await start();

    const first = await run("ffgrep", { pattern: "needle", path: externalRoot });
    const cursor = first.content[0].text.match(/cursor="([^"]+)"/)?.[1];
    expect(cursor).toBeDefined();
    await run("ffgrep", { pattern: "needle", cursor });
    expect(external.grep).toHaveBeenCalledTimes(2);
    expect(workspace.grep).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);

    for (let i = 0; i < 200; i++) await run("ffgrep", { pattern: "needle" });
    await expect(run("ffgrep", { pattern: "needle", cursor })).rejects.toThrow(/cursor expired/);
    expect(workspace.grep).toHaveBeenCalledTimes(200);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects unavailable find and multi-grep cursors before searching", async () => {
  vi.stubEnv("PI_FFF_MULTIGREP", "1");
  const finder = mockFinder();
  vi.spyOn(FilePickerFactory.prototype, "create").mockResolvedValue(finder as any);
  const { start, run } = setup();
  await start();
  await expect(run("fffind", { pattern: "needle", cursor: "missing" })).rejects.toThrow(/cursor expired/);
  await expect(run("fff-multi-grep", { patterns: ["needle"], cursor: "missing" })).rejects.toThrow(/cursor expired/);
  expect(finder.fileSearch).not.toHaveBeenCalled();
  expect(finder.multiGrep).not.toHaveBeenCalled();
});
