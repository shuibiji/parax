/**
 * @fileoverview 验证设计付费测试的参考选择与依赖夹具
 */
import {expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {credentialBoundaryViolations} from "./helpers/autoplan-dual-voice.ts";
import {captureDesignCli, fixture as htmlFixture} from "./helpers/design-html-e2e-fixture.ts";
import {fixture as reviewFixture} from "./helpers/design-review-e2e-fixture.ts";
import {DESIGN_FIXTURE_SLUG, publishedCheckoutPlan} from "./helpers/design-plan-e2e-fixture.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取指定付费设计测试源码
 * @param name 测试文件名
 * @returns 测试源码
 */
const read = (name: string): string => readFileSync(join(ROOT, "test", name), "utf8");

test("finalized Implement consumer fixture retains the exact npm lock contract", () => {
    const source = read("skill-e2e-design-artifact-consumers.test.ts");
    expect(source).toContain('"package-lock.json"');
    expect(source).toContain("install --save-exact @chenglou/pretext@0.0.8");
    expect(source).toContain('"node_modules/@chenglou/pretext"');
    expect(source).not.toMatch(/\.toContain\(`DESIGN_RUN_DIR=/);
});

test("Design Review reference intake isolates state and does not claim an audit", () => {
    const source = read("skill-e2e-design-review.test.ts");
    expect(source).toContain('test("reads only the exact selected finalized content"');
    expect(source).toContain('test("does not read an unselected finalized artifact"');
    expect(source).toContain('CARVE_GUARDS["design-review"]!.requiredReads');
    expect(source).toContain("TMPDIR: fx.browserTmp");
    expect(source).toContain('disallowedTools: ["Write", "Edit", "Agent"');
});

test("selected reference comparison keeps JSON inputs inside the fixture boundary", () => {
    const fx = reviewFixture("reference-input-preflight");
    try {
        const inside = join(fx.root, "tmp", "scope.json");
        const outside = join(fx.browserTmp, "scope.json");
        expect(credentialBoundaryViolations({toolCalls: [{tool: "Write", input: {file_path: inside}}]}, fx.root)).toEqual([]);
        expect(credentialBoundaryViolations({toolCalls: [{tool: "Write", input: {file_path: outside}}]}, fx.root)).toEqual([outside]);
        expect(read("skill-e2e-design-review-observation.test.ts"))
            .toContain('Use temporary JSON inputs only under ${join(fx.root, "tmp")}');
    } finally {
        fx.cleanup();
    }
});

test("selected reference comparison counts the exact Plan read rather than usage probes", () => {
    const fx = reviewFixture("reference-receipt-preflight");
    try {
        const {planPath} = publishedCheckoutPlan(fx, fx.browserTmp);
        const capture = captureDesignCli(fx);
        const cli = [process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published"];
        const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: fx.browserTmp, ...capture.env, PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG};
        const help = Bun.spawnSync([...cli, "--help"], {cwd: fx.root, env});
        expect(help.exitCode).not.toBe(0);
        const result = Bun.spawnSync([...cli, planPath], {cwd: fx.root, env});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const calls = capture.read("parax-plan.ts");
        expect(calls).toHaveLength(2);
        expect(calls.filter(({args}) => args[0] === "read-published" && args[1] === planPath))
            .toEqual([{args: ["read-published", planPath], exitCode: 0}]);
    } finally {
        const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
            {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                TMPDIR: fx.browserTmp, SLUG: "fixture", PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG}, stdout: "ignore", stderr: "pipe"});
        fx.cleanup();
        expect(stop.exitCode, stop.stderr.toString()).toBe(0);
    }
});

test("design fixtures ignore linked dependencies and local browser artifacts", () => {
    for (const create of [htmlFixture, reviewFixture]) {
        const fx = create("clean-preflight");
        try {
            const status = Bun.spawnSync(["git", "status", "--porcelain"], {
                cwd: fx.root, stdout: "pipe", stderr: "pipe",
            });
            expect(status.exitCode, status.stderr.toString()).toBe(0);
            expect(status.stdout.toString()).toBe("");
        } finally {
            fx.cleanup();
        }
    }
});

test("HTML preview fixture launches Browser with its local temporary directory", () => {
    const fx = htmlFixture("template-preview");
    try {
        const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "status"], {
            cwd: fx.root,
            env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                TMPDIR: join(fx.root, "tmp"), SLUG: "fixture", PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG},
            stdout: "pipe", stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const status = JSON.parse(result.stdout.toString());
        expect(status.available, String(status.reason)).toBe(true);
        expect(status.running).toBe(false);
    } finally {
        fx.cleanup();
    }
}, 30_000);

test("Ship lite fixture reads the review ledger array before the HEAD trailer", () => {
    const source = read("skill-e2e-design-review-lite.test.ts");
    expect(source).toContain('.split("\\n---HEAD---\\n")[0]');
    expect(source).not.toContain('.trim().split("\\n").filter(Boolean)');
    expect(source).not.toContain('toContain("parax-design.ts audit list")');
    expect(source).toContain('parax-review-log\\.ts["\']?\\s+write');
    expect(source).toContain('type: "design-review-lite"');
    expect(source).not.toContain('expect(commands).toContain(\'"type":"design-review-lite"\')');
});
