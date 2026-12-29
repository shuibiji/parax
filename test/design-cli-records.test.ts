/**
 * @fileoverview 验证设计终稿和审计产物的 CLI 读写流程
 */
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const roots: string[] = [];

/**
 * 创建设计命令的测试环境
 * @returns 临时目录和隔离环境
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "parax-design-cli-records-"));
    roots.push(root);
    mkdirSync(join(root, "tmp"));
    return {
        root,
        env: {
            ...process.env,
            HOME: join(root, "home"),
            PARAX_STATE_ROOT: join(root, "state"),
            TMPDIR: join(root, "tmp"),
            SLUG: "owner-repo",
            PARAX_PROJECT_SLUG: "owner-repo",
        },
    };
}

/**
 * 执行设计 CLI 并解析 JSON 输出
 * @param fx 设计命令的测试环境
 * @param args CLI 参数
 * @returns JSON 输出
 */
function command(fx: ReturnType<typeof fixture>, args: string[]): Record<string, unknown> {
    const child = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: fx.root,
        env: fx.env,
        stdout: "pipe",
        stderr: "pipe",
    });
    expect(child.exitCode, child.stderr.toString()).toBe(0);
    return JSON.parse(child.stdout.toString()) as Record<string, unknown>;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design artifact CLI", () => {
    test("writes, reads, and lists one exact finalized prototype", () => {
        const fx = fixture();
        expect(Bun.spawnSync(["git", "init", "-q", "-b", "main", fx.root]).exitCode).toBe(0);
        const designDir = command(fx, ["finalized", "prepare", "dashboard"]).designDir as string;
        expect(command(fx, ["finalized", "list"])).toEqual({finalized: []});
        const staged = join(fx.root, "prototype.html");
        const input = join(fx.root, "input.json");
        writeFileSync(staged, "<!doctype html><title>Dashboard</title>\n");
        writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null,
            mode: "freeform", pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "dashboard"}));
        const written = command(fx, ["finalized", "write", designDir, input, staged]);
        expect(written).toMatchObject({designDir, metadata: {html_file: join(designDir, "finalized.html"), branch: "main"},
            content: "<!doctype html><title>Dashboard</title>\n"});
        expect(command(fx, ["finalized", "read", designDir])).toEqual(written);
        expect(command(fx, ["finalized", "list"])).toEqual({finalized: [{designDir, metadata: written.metadata, mtimeMs: statSync(join(designDir, "finalized.html")).mtimeMs}]});
    });

    test("checks formal Plan attribution on save without reopening the selected body", () => {
        const fx = fixture();
        expect(Bun.spawnSync(["git", "init", "-q", "-b", "main", fx.root]).exitCode).toBe(0);
        const designDir = command(fx, ["finalized", "prepare", "queue"]).designDir as string;
        const input = join(fx.root, "source.json");
        const staged = join(fx.root, "page.html");
        writeFileSync(staged, "<main>Queue</main>");
        const name = "tester--main-plan-20260822-120000.md";
        const selected = `parax-plan://owner-repo/${name}`;
        const page = {source_mockup: null, mode: "plan-driven", framework: "vanilla", iterations: 0,
            pretext_tier: "Simple layout", screen: "queue"};
        const args = ["finalized", "write", designDir, input, staged];
        for (const source of [join(fx.root, name), `parax-plan://other/${name}`, "parax-plan://owner-repo/notes.md"]) {
            writeFileSync(input, JSON.stringify({...page, source_plan: source}));
            const child = Bun.spawnSync([process.execPath, CLI, ...args], {cwd: fx.root, env: fx.env});
            expect(child.exitCode).toBe(1);
            expect(child.stderr.toString()).toContain("formal Plan in the current project");
        }
        writeFileSync(input, JSON.stringify({...page, source_plan: selected}));
        expect(command(fx, args)).toMatchObject({metadata: {source_plan: selected}});
    });

    test("serializes concurrent identical finalized writes", async () => {
        const fx = fixture();
        expect(Bun.spawnSync(["git", "init", "-q", "-b", "main", fx.root]).exitCode).toBe(0);
        const designDir = command(fx, ["finalized", "prepare", "concurrent"]).designDir as string;
        const staged = join(fx.root, "concurrent.html");
        const input = join(fx.root, "input.json");
        writeFileSync(staged, "<!doctype html><title>Concurrent</title>\n");
        writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null,
            mode: "freeform", pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "concurrent"}));
        const children = [0, 1].map(() => Bun.spawn(
            [process.execPath, CLI, "finalized", "write", designDir, input, staged],
            {cwd: fx.root, env: fx.env, stdout: "pipe", stderr: "pipe"},
        ));
        const results = await Promise.all(children.map(async (child) => {
            const [exitCode, stdout, stderr] = await Promise.all([
                child.exited,
                new Response(child.stdout).text(),
                new Response(child.stderr).text(),
            ]);
            return {exitCode, stdout, stderr};
        }));
        expect(results.map((result) => result.exitCode), JSON.stringify(results)).toEqual([0, 0]);
        const outputs = results.map((result) => JSON.parse(result.stdout));
        for (const output of outputs) {
            expect(output).toMatchObject({metadata: {html_file: join(designDir, "finalized.html"), framework: "vanilla"},
                content: "<!doctype html><title>Concurrent</title>\n"});
        }
        expect(outputs).toContainEqual(command(fx, ["finalized", "read", designDir]));
    });

    test("reads the exact framework source and ten-field metadata", () => {
        const fx = fixture();
        expect(Bun.spawnSync(["git", "init", "-q", "-b", "main", fx.root]).exitCode).toBe(0);
        const designDir = command(fx, ["finalized", "prepare", "dashboard"]).designDir as string;
        const staged = join(fx.root, "prototype.tsx");
        const input = join(fx.root, "input.json");
        writeFileSync(staged, "export function Dashboard() { return <main>Dashboard</main>; }\n");
        const page = {source_mockup: null, source_plan: null,
            mode: "freeform", pretext_tier: "Simple layout", framework: "react", iterations: 0, screen: "dashboard"};
        writeFileSync(input, JSON.stringify(page));
        const written = command(fx, ["finalized", "write", designDir, input, staged]);
        expect(Object.keys(written.metadata as object).sort()).toEqual([
            "branch", "date", "framework", "html_file", "iterations", "mode", "pretext_tier", "screen", "source_mockup", "source_plan",
        ]);
        expect(written).toMatchObject({metadata: {...page, branch: "main", html_file: join(designDir, "finalized.tsx"),
            date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)},
            content: "export function Dashboard() { return <main>Dashboard</main>; }\n"});
        expect(command(fx, ["finalized", "read", designDir])).toEqual(written);
    });

    test("writes and reads limitation lists through the report CLI", () => {
        const fx = fixture();
        const input = join(fx.root, "scope.json");
        const scope = {url: "https://example.invalid/checkout", mode: "Quick",
            pages: ["Checkout recovery page at /; one direct discrepancy only"], references: [],
            limitations: ["Synthetic report-only scope", "Keyboard behavior and payment submission were not exercised"]};
        writeFileSync(input, JSON.stringify(scope));
        const created = command(fx, ["audit", "report-create", input]);
        const path = created.reportPath as string;
        expect(created.content).toContain(`- Limitations:\n  - ${scope.limitations.join("\n  - ")}`);
        expect(command(fx, ["audit", "report-read", path])).toEqual(created);
        writeFileSync(input, JSON.stringify({...scope, limitations: ["Valid text", 42]}));
        for (const args of [["audit", "report-create", input], ["audit", "report-section", path, "Scope", input]]) {
            const rejected = Bun.spawnSync([process.execPath, CLI, ...args], {
                cwd: fx.root, env: fx.env, stdout: "pipe", stderr: "pipe",
            });
            expect(rejected.exitCode).toBe(1);
        }
        expect(command(fx, ["audit", "report-read", path])).toEqual(created);
    });

    test("recreates a same-day domain report without retaining the prior first impression or scores", () => {
        const fx = fixture();
        const scope = join(fx.root, "scope.json");
        writeFileSync(scope, JSON.stringify({url: "https://example.invalid/", mode: "Full",
            pages: ["https://example.invalid/"], references: [], limitations: "First pass"}));
        const first = command(fx, ["audit", "report-create", scope]);
        const path = first.reportPath as string;
        const section = join(fx.root, "section.json");
        writeFileSync(section, JSON.stringify({body: "Old first impression"}));
        command(fx, ["audit", "report-section", path, "First Impression", section]);
        const grades = Object.fromEntries(["hierarchy", "typography", "spacing", "color", "interaction",
            "responsive", "content", "aiSlop", "motion", "performance"].map((name) => [name, "B"]));
        const scores = join(fx.root, "scores.json");
        writeFileSync(scores, JSON.stringify({designScore: "B", aiSlopScore: "B",
            categoryGrades: grades, rationale: "Old scores"}));
        command(fx, ["audit", "report-scores", path, "baseline", scores]);
        const baseline = command(fx, ["audit", "baseline-write", path]);
        expect(command(fx, ["audit", "baseline-read", baseline.path as string])).toMatchObject({designScore: "B"});

        expect(command(fx, ["audit", "baseline-list"])).toEqual({baselines: [{path: baseline.path,
            url: "https://example.invalid/", date: (baseline.baseline as {date: string}).date}]});
        const other = join(fx.root, "previous.json");
        const foreign = Bun.spawnSync([process.execPath, CLI, "audit", "baseline-read", other], {cwd: fx.root, env: fx.env});
        expect(foreign.exitCode).toBe(1);
        expect(foreign.stderr.toString()).toContain("current project's designs directory");

        writeFileSync(scope, JSON.stringify({url: "https://example.invalid/", mode: "Quick",
            pages: ["https://example.invalid/"], references: [], limitations: "Second pass"}));
        const second = command(fx, ["audit", "report-create", scope]);
        expect(second.reportPath).toBe(path);
        const read = command(fx, ["audit", "report-read", path]);
        expect(read.scores).toBeNull();
        expect(read.findings).toEqual([]);
        expect(read.content).toContain("Second pass");
        expect(read.content).not.toMatch(/Old first impression|Old scores/);
        expect(command(fx, ["audit", "baseline-read", baseline.path as string])).toMatchObject({designScore: "B"});

        const malformed = "# Design Audit\n\n## Scope\n\nBroken\n";
        const project = join(fx.env.PARAX_STATE_ROOT, "projects/owner-repo");
        projectRows(project, "UPDATE parax_designs SET content = ? WHERE kind = 'audit'", malformed);
        const rejected = Bun.spawnSync([process.execPath, CLI, "audit", "report-create", scope], {
            cwd: fx.root, env: fx.env, stdout: "pipe", stderr: "pipe",
        });
        expect(rejected.exitCode).toBe(1);
        expect(projectRows(project, "SELECT content FROM parax_designs WHERE kind = 'audit'")).toEqual([{content: malformed}]);
    });

    test("rejects an explicitly empty state root before writing project settings", () => {
        const fx = fixture();
        const result = Bun.spawnSync([process.execPath, CLI, "audit", "bootstrap-decline"], {
            cwd: fx.root, env: {...fx.env, PARAX_STATE_ROOT: ""},
        });
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("ParaX state root must be absolute");
        expect(existsSync(join(fx.env.HOME, ".parax"))).toBe(false);
    });

    test("clears an absent bootstrap choice without creating the state root", () => {
        const fx = fixture();
        expect(command(fx, ["audit", "bootstrap-clear"])).toEqual({declined: false});
        expect(existsSync(fx.env.PARAX_STATE_ROOT)).toBe(false);
    });

    test("persists a declined test bootstrap choice without creating it on status", () => {
        const fx = fixture();
        const initial = command(fx, ["audit", "bootstrap-status"]);
        expect(initial.declined).toBe(false);
        expect(command(fx, ["audit", "baseline-list"])).toEqual({baselines: []});
        expect(command(fx, ["approval", "list"])).toEqual({approvals: []});
        expect(existsSync(fx.env.PARAX_STATE_ROOT)).toBe(false);
        expect(command(fx, ["audit", "bootstrap-decline"])).toEqual({declined: true});
        expect(command(fx, ["audit", "bootstrap-status"])).toEqual({declined: true});
        const project = join(fx.env.PARAX_STATE_ROOT, "projects/owner-repo");
        projectRows(project, "UPDATE parax_project_configs SET base_branch = 'release'");
        expect(command(fx, ["audit", "bootstrap-clear"])).toEqual({declined: false});
        expect(command(fx, ["audit", "bootstrap-status"])).toEqual({declined: false});
        expect(projectRows(project, "SELECT base_branch, no_test_bootstrap FROM parax_project_configs"))
            .toEqual([{base_branch: "release", no_test_bootstrap: 0}]);
        const rejected = Bun.spawnSync([process.execPath, CLI, "audit", "bootstrap-decline", "unexpected"], {
            cwd: fx.root, env: fx.env, stdout: "pipe", stderr: "pipe",
        });
        expect(rejected.exitCode).toBe(2);
        expect(rejected.stderr.toString()).toContain("bootstrap-status|decline|clear with exact arguments");
    });

});
