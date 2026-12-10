/**
 * @fileoverview 验证全局配置的多进程写入和持久化行为
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const SOURCE = join(ROOT, "bin", "parax-config.ts");
let sandbox = UNINITIALIZED_DIR;
let home = "";
let stateRoot = "";
let configFile = "";

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * 生成隔离环境变量
 * @returns 子进程环境变量
 */
function env(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    PARAX_STATE_ROOT: stateRoot,
  };
}

/**
 * 同步执行配置 CLI
 * @param args CLI 参数
 * @returns 命令结果
 */
function run(args: readonly string[]): RunResult {
  const p = Bun.spawnSync([process.execPath, SOURCE, ...args], {
    cwd: sandbox,
    env: env(),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: p.exitCode,
    stdout: p.stdout.toString(),
    stderr: p.stderr.toString(),
  };
}

/**
 * 通过生产批量接口应用配置变更
 * @param changes 配置变更
 * @returns 命令结果
 */
function runBatch(changes: readonly Record<string, unknown>[]): RunResult {
  const code = [
    `import {applyConfigChanges} from ${JSON.stringify(pathToFileURL(SOURCE).href)};`,
    `applyConfigChanges(${JSON.stringify(changes)});`,
  ].join("\n");
  const result = Bun.spawnSync([process.execPath, "-e", code], {
    cwd: sandbox,
    env: env(),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

/**
 * 读取已存配置
 * @returns 配置键值
 */
function stored(): Record<string, string> {
  return JSON.parse(readFileSync(configFile, "utf8")) as Record<string, string>;
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "parax-config-concurrency-"));
  home = join(sandbox, "home");
  stateRoot = join(sandbox, "state-root");
  configFile = join(stateRoot, "config.json");
  mkdirSync(home, {recursive: true});
  mkdirSync(stateRoot, {recursive: true});
});

afterEach(() => {
  rmSync(sandbox, {recursive: true, force: true});
});

describe("parax-config real CLI persistence", () => {
  test("set persists; get, list, and is-set read the same file", () => {
    expect(run(["is-set", "codex_reviews"])).toEqual({
      exitCode: 0,
      stdout: "false",
      stderr: "",
    });

    expect(run(["set", "codex_reviews", "disabled"]).exitCode).toBe(0);
    expect(run(["get", "codex_reviews"]).stdout).toBe("disabled");
    expect(run(["is-set", "codex_reviews"]).stdout).toBe("true");
    const list = JSON.parse(run(["list"]).stdout) as Array<Record<string, string>>;
    expect(list).toContainEqual({key: "codex_reviews", value: "disabled", source: "set"});
    expect(existsSync(join(home, ".parax", "config.json"))).toBe(false);
  });

  test("a second setting preserves the first; invalid input changes nothing", () => {
    expect(run(["set", "codex_reviews", "disabled"]).exitCode).toBe(0);
    expect(run(["set", "update_check", "false"]).exitCode).toBe(0);
    expect(stored()).toMatchObject({codex_reviews: "disabled", update_check: "false"});

    const before = readFileSync(configFile, "utf8");
    const invalid = run(["set", "update_check", "not-a-boolean"]);
    expect(invalid.exitCode).toBe(1);
    expect(readFileSync(configFile, "utf8")).toBe(before);
  });
  test("applies selected set and reset actions in one locked write", () => {
    expect(run(["set", "codex_reviews", "disabled"]).exitCode).toBe(0);
    expect(run(["set", "update_check", "false"]).exitCode).toBe(0);

    const result = runBatch([
      {key: "skip_eng_review", label: "Skip engineering review", action: "set", value: "true", previous: "false"},
      {key: "update_check", label: "Update checks", action: "reset", previous: "false"},
      {key: "branch_naming_default", label: "Branch creation", action: "set", value: "smart", previous: "ask"},
    ]);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(stored()).toEqual({
      codex_reviews: "disabled",
      skip_eng_review: "true",
      branch_naming_default: "smart",
    });
  });

  test("rejects an invalid batch before changing any stored value", () => {
    expect(run(["set", "codex_reviews", "disabled"]).exitCode).toBe(0);
    const before = readFileSync(configFile, "utf8");
    const result = runBatch([
      {key: "skip_eng_review", label: "Skip engineering review", action: "set", value: "true", previous: "false"},
      {key: "unknown", label: "Unknown", action: "reset", previous: "false"},
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(readFileSync(configFile, "utf8")).toBe(before);
  });

  test("five real writers preserve five independent settings", async () => {
    const settings = [
      ["branch_naming_default", "smart"],
      ["routing_declined", "true"],
      ["update_check", "false"],
      ["codex_reviews", "disabled"],
      ["skip_eng_review", "true"],
    ] as const;
    const writers = settings.map(([key, value]) => Bun.spawn([process.execPath, SOURCE, "set", key, value], {
      cwd: sandbox,
      env: env(),
      stdout: "ignore",
      stderr: "inherit",
    }));
    expect(await Promise.all(writers.map((writer) => writer.exited))).toEqual(settings.map(() => 0));
    expect(stored()).toEqual(Object.fromEntries(settings));
  });
});
