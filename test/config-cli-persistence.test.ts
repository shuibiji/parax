/**
 * @fileoverview 验证全局配置的多进程写入和持久化行为
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {withParaxDbReadOnly} from "../lib/db";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const SOURCE = join(ROOT, "bin", "parax-config.ts");
const STORE = join(ROOT, "lib", "config", "store.ts");
let sandbox = UNINITIALIZED_DIR;
let home = "";
let stateRoot = "";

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
    `import {applyConfigChanges} from ${JSON.stringify(pathToFileURL(STORE).href)};`,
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
function stored() {
  return withParaxDbReadOnly(stateRoot, (db) => db.query(`SELECT * FROM parax_user_configs
    WHERE user_id = (SELECT state_value FROM parax_local_state WHERE state_key = 'current_user_id')`).get());
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "parax-config-cli-persistence-"));
  home = join(sandbox, "home");
  stateRoot = join(sandbox, "state-root");
  mkdirSync(home, {recursive: true});
  mkdirSync(stateRoot, {recursive: true});
});

afterEach(() => {
  rmSync(sandbox, {recursive: true, force: true});
});

describe("parax-config real CLI persistence", () => {
  test("set persists; get, list, and is-set read the same row", () => {
    expect(run(["is-set", "external_reviews"])).toEqual({
      exitCode: 0,
      stdout: "false",
      stderr: "",
    });

    expect(run(["set", "external_reviews", "disabled"]).exitCode).toBe(0);
    expect(run(["get", "external_reviews"]).stdout).toBe("disabled");
    expect(run(["is-set", "external_reviews"]).stdout).toBe("true");
    const list = JSON.parse(run(["list"]).stdout) as Array<Record<string, string>>;
    expect(list).toContainEqual({key: "external_reviews", value: "disabled", source: "set"});
    expect(existsSync(join(home, ".parax", "parax.db"))).toBe(false);
  });

  test("a second setting preserves the first; invalid input changes nothing", () => {
    expect(run(["set", "external_reviews", "disabled"]).exitCode).toBe(0);
    expect(run(["set", "update_check", "false"]).exitCode).toBe(0);
    expect(stored()).toMatchObject({external_reviews: "disabled", update_check: 0});

    const before = stored();
    const invalid = run(["set", "update_check", "not-a-boolean"]);
    expect(invalid.exitCode).toBe(1);
    expect(stored()).toEqual(before);
  });
  test("applies selected set and reset actions in one transaction", () => {
    expect(run(["set", "external_reviews", "disabled"]).exitCode).toBe(0);
    expect(run(["set", "update_check", "false"]).exitCode).toBe(0);

    const result = runBatch([
      {key: "skip_eng_review", label: "Skip engineering review", action: "set", value: "true", previous: "false"},
      {key: "update_check", label: "Update checks", action: "reset", previous: "false"},
      {key: "branch_naming_default", label: "Branch creation", action: "set", value: "smart", previous: "ask"},
    ]);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(stored()).toMatchObject({
      external_reviews: "disabled",
      skip_eng_review: 1,
      update_check: 1,
      branch_naming_default: "smart",
      routing_declined: 0,
      api_recovery_enabled: 1,
      explicit_keys_json: '["external_reviews","skip_eng_review","branch_naming_default"]',
    });
  });

  test("rejects an invalid batch before changing any stored value", () => {
    expect(run(["set", "external_reviews", "disabled"]).exitCode).toBe(0);
    const before = stored();
    const result = runBatch([
      {key: "skip_eng_review", label: "Skip engineering review", action: "set", value: "true", previous: "false"},
      {key: "unknown", label: "Unknown", action: "reset", previous: "false"},
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain('config: unknown key "unknown"');
    expect(stored()).toEqual(before);
  });

  test("five real writers preserve five independent settings", async () => {
    const settings = [
      ["branch_naming_default", "smart"],
      ["routing_declined", "true"],
      ["update_check", "false"],
      ["external_reviews", "disabled"],
      ["skip_eng_review", "true"],
    ] as const;
    const writers = settings.map(([key, value]) => Bun.spawn([process.execPath, SOURCE, "set", key, value], {
      cwd: sandbox,
      env: env(),
      stdout: "ignore",
      stderr: "inherit",
    }));
    expect(await Promise.all(writers.map((writer) => writer.exited))).toEqual(settings.map(() => 0));
    expect(stored()).toMatchObject({
      branch_naming_default: "smart", routing_declined: 1, update_check: 0, external_reviews: "disabled", skip_eng_review: 1,
    });
    const list = JSON.parse(run(["list"]).stdout) as Array<{key: string; value: string; source: string}>;
    expect(Object.fromEntries(list.filter((item) => item.source === "set").map(({key, value}) => [key, value])))
      .toEqual(Object.fromEntries(settings));
  });
});
