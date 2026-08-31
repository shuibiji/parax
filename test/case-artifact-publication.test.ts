#!/usr/bin/env bun
/**
 * @fileoverview 验证持续计划中的 CASE 分阶段原子发布命令
 */

import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {extractCaseReport} from "../lib/plan-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const TEMPLATE = join(ROOT, "skills", "plan-case", "SKILL.md.tmpl");
const GENERATED = join(ROOT, "skills", "plan-case", "SKILL.md");
const PLAN_CLI = join(ROOT, "bin", "parax-plan.ts");
const SLUG_CLI = join(ROOT, "bin", "parax-slug.ts");
const dirs: string[] = [];
const VALID_CASE = [
    "### S1: Returns the saved value",
    "Given a saved value exists",
    "When the value is requested",
    "Then the saved value is returned",
    "",
].join("\n");

interface Fixture {
    root: string;
    home: string;
    stateRoot: string;
    repo: string;
    plan: string;
    body: string;
    planTemp: string;
    planBase: string;
}

/**
 * 提取唯一的 CASE 发布命令块
 * @param text Skill 产物正文
 * @returns CASE 发布命令
 */
function publicationBlock(text: string): string {
    const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
    const found = blocks.filter((block) => block.includes("parax-plan.ts case-replace"));
    expect(found, "expected one production CASE publication block").toHaveLength(1);
    return found[0]!;
}

/**
 * 运行夹具仓库中的命令
 * @param fixture 发布命令夹具
 * @param command 命令及参数
 * @returns 子进程结果
 */
function command(fixture: Fixture, command: string[]) {
    return spawnSync(command[0]!, command.slice(1), {
        cwd: fixture.repo,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fixture.home,
            PARAX_STATE_ROOT: fixture.stateRoot,
        },
    });
}

/**
 * 为当前正式计划准备一组修订暂存文件
 * @param fixture 发布命令夹具
 */
function prepareRevision(fixture: Fixture): void {
    const result = command(fixture, [process.execPath, PLAN_CLI, "revision-prepare", fixture.plan]);
    expect(result.status, result.stderr).toBe(0);
    const values = Object.fromEntries(result.stdout.trim().split("\n").map((line) => {
        const separator = line.indexOf("=");
        return [line.slice(0, separator), line.slice(separator + 1)];
    }));
    fixture.planTemp = values["PLAN_TEMP"]!;
    fixture.planBase = values["PLAN_BASE"]!;
    writeFileSync(fixture.planTemp, readFileSync(fixture.plan));
}

/**
 * 创建隔离的正式计划和 CASE 暂存文件
 * @returns 发布命令夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-case-publication-"));
    dirs.push(root);
    const home = join(root, "home");
    const stateRoot = join(home, ".parax");
    const repo = join(root, "repo");
    mkdirSync(home);
    mkdirSync(repo);
    const created: Fixture = {
        root,
        home,
        stateRoot,
        repo,
        plan: "",
        body: join(root, "case-body.md"),
        planTemp: "",
        planBase: "",
    };
    for (const args of [
        ["git", "init", "-q", "-b", "main"],
        ["git", "config", "user.name", "case fixture"],
        ["git", "config", "user.email", "case@fixture.test"],
    ]) {
        const result = command(created, args);
        expect(result.status, result.stderr).toBe(0);
    }
    writeFileSync(join(repo, "README.md"), "fixture\n");
    expect(command(created, ["git", "add", "README.md"]).status).toBe(0);
    expect(command(created, ["git", "commit", "-qm", "fixture"]).status).toBe(0);
    const slug = command(created, [process.execPath, SLUG_CLI]);
    expect(slug.status, slug.stderr).toBe(0);
    const projectDir = join(stateRoot, "projects", slug.stdout.trim());
    mkdirSync(projectDir, {recursive: true});
    created.plan = join(projectDir, "tester-main-plan-20260830-010203.md");
    writeFileSync(created.plan, [
        "# Plan",
        "",
        "## Problem Statement",
        "Build it.",
        "",
        "## PARAX REVIEW REPORT",
        "",
        "NO UNRESOLVED DECISIONS",
        "",
    ].join("\n"));
    writeFileSync(created.body, VALID_CASE);
    prepareRevision(created);
    return created;
}

/**
 * 执行 Skill 中的 CASE 发布命令
 * @param fixture 发布命令夹具
 * @param block Bash 命令块
 * @returns 子进程结果
 */
function run(fixture: Fixture, block: string) {
    return spawnSync("bash", ["-u", "-o", "pipefail", "-c", block], {
        cwd: fixture.repo,
        encoding: "utf8",
        timeout: 20_000,
        env: {
            ...process.env,
            HOME: fixture.home,
            PARAX_STATE_ROOT: fixture.stateRoot,
            PARAX_ROOT: ROOT,
            PLAN_FILE: fixture.plan,
            PLAN_TEMP: fixture.planTemp,
            PLAN_BASE: fixture.planBase,
            CASE_TEMP: fixture.body,
        },
    });
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("embedded CASE publication", () => {
    test("template and generated product execute the same publication block", () => {
        const fromTemplate = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        expect(publicationBlock(readFileSync(GENERATED, "utf8"))).toBe(fromTemplate);

        const current = fixture();
        const before = readFileSync(current.plan, "utf8");
        expect(extractCaseReport(before)).toBeNull();
        const result = run(current, fromTemplate);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain(`CASE_PUBLISHED_IN_PLAN=${current.plan}`);
        expect(existsSync(current.body)).toBe(false);
        expect(extractCaseReport(readFileSync(current.plan, "utf8"))).toBe(VALID_CASE);
        expect(readFileSync(current.plan, "utf8")).toMatch(
            /## PARAX REVIEW REPORT[\s\S]*## PARAX CASE REPORT[\s\S]*$/,
        );
    });

    test("an invalid staged body leaves the current plan unchanged", () => {
        const current = fixture();
        const block = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        const before = readFileSync(current.plan, "utf8");
        writeFileSync(current.body, "### S1: Incomplete\nGiven input\nWhen it runs\n");
        const result = run(current, block);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain("INVALID_CASE");
        expect(readFileSync(current.plan, "utf8")).toBe(before);
        expect(existsSync(current.body)).toBe(true);
    });

    test("staging a rerun cannot expose a partial replacement", () => {
        const current = fixture();
        const block = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        expect(run(current, block).status).toBe(0);
        const published = readFileSync(current.plan, "utf8");
        const replacement = join(current.root, "replacement.md");
        writeFileSync(replacement, VALID_CASE.replaceAll("saved value", "updated value"));
        expect(readFileSync(current.plan, "utf8")).toBe(published);
        expect(extractCaseReport(published)).toBe(VALID_CASE);
    });

    test("a same-plan rerun replaces the one current CASE", () => {
        const current = fixture();
        const block = publicationBlock(readFileSync(TEMPLATE, "utf8"));
        expect(run(current, block).status).toBe(0);
        const replacement = join(current.root, "replacement.md");
        const updated = VALID_CASE.replaceAll("saved value", "updated value");
        writeFileSync(replacement, updated);
        current.body = replacement;
        prepareRevision(current);
        const second = run(current, block);
        expect(second.status, second.stderr).toBe(0);
        const plan = readFileSync(current.plan, "utf8");
        expect(extractCaseReport(plan)).toBe(updated);
        expect(plan.match(/^## PARAX CASE REPORT$/gm)).toHaveLength(1);
    });
});
