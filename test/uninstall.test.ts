import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin", "parax-uninstall.ts");

let sandbox = "";
let home = "";
let stateRoot = "";

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "parax-uninstall-"));
  home = join(sandbox, "home");
  stateRoot = join(sandbox, "state");
  mkdirSync(home, {recursive: true});
});

afterEach(() => {
  rmSync(sandbox, {recursive: true, force: true});
});

function run(
  args: string[] = [],
  input?: string,
): {exitCode: number; stdout: string; stderr: string} {
  const p = Bun.spawnSync([process.execPath, BIN, ...args], {
    cwd: ROOT,
    env: {...process.env, HOME: home, PARAX_STATE_ROOT: stateRoot},
    stdin: input === undefined ? undefined : Buffer.from(input),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: p.exitCode,
    stdout: p.stdout.toString(),
    stderr: p.stderr.toString(),
  };
}

// 不标 Record<string, string>:noUncheckedIndexedAccess 下那样取出来全是
// string | undefined,每个 paths.xxx 都要断言。让 TS 推出精确形状,键名也能查错。
function createLayout() {
  const paths = {
    claudeParax: join(home, ".claude", "skills", "parax-review"),
    claudeRuntime: join(home, ".claude", "skills", "parax"),
    claudeOther: join(home, ".claude", "skills", "other-tool"),
    claudeSimilar: join(home, ".claude", "skills", "paraxical"),
    codexParax: join(home, ".codex", "skills", "parax"),
    codexSkill: join(home, ".codex", "skills", "parax-ship"),
    codexOther: join(home, ".codex", "skills", "other-tool"),
    state: stateRoot,
  };
  for (const p of Object.values(paths)) {
    mkdirSync(p, {recursive: true});
    writeFileSync(join(p, "sentinel"), p);
  }
  return paths;
}

describe("parax-uninstall", () => {
  test("clean isolated HOME and state root report nothing to remove", () => {
    const r = run(["--force"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("Nothing to remove");
  });

  test("without confirmation, previews absolute temp targets and removes nothing", () => {
    const paths = createLayout();
    const r = run([], "n\n");
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("This will remove parax from your system");
    expect(r.stdout).toContain(paths.claudeParax);
    expect(r.stdout).toContain(paths.codexParax);
    expect(r.stdout).toContain(stateRoot);
    expect(r.stdout).toContain("Aborted.");
    for (const p of Object.values(paths)) {
      expect(existsSync(p)).toBe(true);
    }
  });

  test("--force removes only parax-prefixed host entries and isolated state", () => {
    const paths = createLayout();
    const r = run(["--force"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("parax uninstalled");

    expect(existsSync(paths.claudeParax)).toBe(false);
    expect(existsSync(paths.claudeRuntime)).toBe(false);
    expect(existsSync(paths.codexParax)).toBe(false);
    expect(existsSync(paths.codexSkill)).toBe(false);
    expect(existsSync(paths.state)).toBe(false);

    expect(existsSync(paths.claudeOther)).toBe(true);
    expect(existsSync(paths.claudeSimilar)).toBe(true);
    expect(existsSync(paths.codexOther)).toBe(true);
  });

  test("--keep-state removes host entries but preserves PARAX_STATE_ROOT", () => {
    const paths = createLayout();
    const r = run(["--force", "--keep-state"]);
    expect(r.exitCode).toBe(0);
    expect(existsSync(paths.claudeParax)).toBe(false);
    expect(existsSync(paths.codexParax)).toBe(false);
    expect(existsSync(paths.state)).toBe(true);
    expect(existsSync(join(paths.state, "sentinel"))).toBe(true);
  });

  test("PARAX_STATE_ROOT takes precedence over HOME/.parax", () => {
    const realByHome = join(home, ".parax");
    mkdirSync(realByHome, {recursive: true});
    writeFileSync(join(realByHome, "sentinel"), "keep");
    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(join(stateRoot, "sentinel"), "remove");

    expect(run(["--force"]).exitCode).toBe(0);
    expect(existsSync(stateRoot)).toBe(false);
    expect(existsSync(join(realByHome, "sentinel"))).toBe(true);
  });

  test("an unknown argument is rejected before anything is touched", () => {
    const paths = createLayout();
    const r = run(["--bogus"], "n\n");
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('unknown argument "--bogus"');
    for (const p of Object.values(paths)) {
      expect(existsSync(p)).toBe(true);
    }
  });

  test("--help prints usage and deletes nothing", () => {
    const paths = createLayout();
    const r = run(["--help"], "");
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("Usage: parax-uninstall");
    expect(r.stdout).toContain("--keep-state");
    for (const p of Object.values(paths)) {
      expect(existsSync(p)).toBe(true);
    }
  });
});
