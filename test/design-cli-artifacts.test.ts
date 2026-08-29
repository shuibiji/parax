/**
 * @fileoverview 验证设计终稿和审计产物的 CLI 读写流程
 */
import {afterEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
/**
 * 创建指定尺寸的 PNG 夹具
 * @param width 图片宽度
 * @param height 图片高度
 * @returns PNG 内容
 */
function png(width: number, height: number): Buffer {
    const bytes = Buffer.from(TINY_PNG);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
}
const roots: string[] = [];

/**
 * 创建设计 CLI 夹具
 * @returns 临时目录和隔离环境
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "parax-design-cli-artifacts-"));
    roots.push(root);
    return {
        root,
        env: {
            ...process.env,
            HOME: join(root, "home"),
            PARAX_STATE_ROOT: join(root, "state"),
            SLUG: "owner-repo",
        },
    };
}

/**
 * 执行设计 CLI 并解析 JSON 输出
 * @param fx CLI 夹具
 * @param args CLI 参数
 * @param env 环境覆盖值
 * @returns JSON 输出
 */
function command(fx: ReturnType<typeof fixture>, args: string[], env: Record<string, string> = {}): Record<string, unknown> {
    const child = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: fx.root,
        env: {...fx.env, ...env},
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
        const created = command(fx, ["run", "create"], {
            DESIGN_SCREEN: "Dashboard",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "html",
            DESIGN_INPUT_TYPE: "approved-run",
            DESIGN_INPUT_VALUE: "approved-dashboard",
            DESIGN_RUN_ID: "dashboard-html",
        });
        const runDir = created.runDir as string;
        expect(command(fx, ["finalized", "list"])).toEqual({finalized: []});
        const staged = join(fx.root, "prototype.html");
        writeFileSync(staged, "<!doctype html><title>Dashboard</title>\n");
        const written = command(fx, ["finalized", "write"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_FINALIZED_SOURCE_TYPE: "approved-run",
            DESIGN_FINALIZED_SOURCE_VALUE: "approved-dashboard",
            DESIGN_FINALIZED_STAGED: staged,
            DESIGN_FINALIZED_OUTPUT_TYPE: "html",
        });
        expect(written).toMatchObject({runId: "dashboard-html", pretextVersion: "0.0.8"});
        expect(command(fx, ["finalized", "read"], {DESIGN_RUN_DIR: runDir})).toEqual(written);
        expect(command(fx, ["finalized", "dependencies"], {DESIGN_RUN_DIR: runDir})).toEqual({});
        expect(command(fx, ["finalized", "list"])).toMatchObject({finalized: [
            expect.objectContaining({metadata: expect.objectContaining({runId: "dashboard-html"})}),
        ]});
    });

    test("serializes concurrent identical finalized writes", async () => {
        const fx = fixture();
        const created = command(fx, ["run", "create"], {
            DESIGN_SCREEN: "Concurrent prototype",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "html",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Concurrent finalized output",
            DESIGN_RUN_ID: "concurrent-finalized",
        });
        const runDir = created.runDir as string;
        const staged = join(fx.root, "concurrent.html");
        writeFileSync(staged, "<!doctype html><title>Concurrent</title>\n");
        const env = {
            ...fx.env,
            DESIGN_RUN_DIR: runDir,
            DESIGN_FINALIZED_SOURCE_TYPE: "description",
            DESIGN_FINALIZED_SOURCE_VALUE: "Concurrent finalized output",
            DESIGN_FINALIZED_STAGED: staged,
            DESIGN_FINALIZED_OUTPUT_TYPE: "html",
        };
        const children = [0, 1].map(() => Bun.spawn(
            [process.execPath, CLI, "finalized", "write"],
            {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"},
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
        expect(outputs[0]).toEqual(outputs[1]);
        expect(outputs[0]).toMatchObject({
            runId: "concurrent-finalized",
            outputType: "html",
            outputPath: join(runDir, "finalized.html"),
        });
        expect(command(fx, ["finalized", "read"], {DESIGN_RUN_DIR: runDir}))
            .toEqual(outputs[0]);
    });

    test("reads the exact framework dependency handoff", () => {
        const fx = fixture();
        const created = command(fx, ["run", "create"], {
            DESIGN_SCREEN: "Dashboard framework",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "html",
            DESIGN_INPUT_TYPE: "approved-run",
            DESIGN_INPUT_VALUE: "approved-dashboard",
            DESIGN_RUN_ID: "dashboard-tsx",
        });
        const runDir = created.runDir as string;
        const staged = join(fx.root, "prototype.tsx");
        writeFileSync(staged, "export function Dashboard() { return <main>Dashboard</main>; }\n");
        command(fx, ["finalized", "write"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_FINALIZED_SOURCE_TYPE: "approved-run",
            DESIGN_FINALIZED_SOURCE_VALUE: "approved-dashboard",
            DESIGN_FINALIZED_STAGED: staged,
            DESIGN_FINALIZED_OUTPUT_TYPE: "tsx",
        });
        expect(command(fx, ["finalized", "dependencies"], {DESIGN_RUN_DIR: runDir})).toEqual({
            "@chenglou/pretext": "0.0.8",
        });
    });

    test("creates, registers, finalizes, and reads one audit", () => {
        const fx = fixture();
        const created = command(fx, ["audit", "create"], {
            DESIGN_AUDIT_ID: "dashboard-review",
            DESIGN_AUDIT_URL: "https://example.test/dashboard",
            DESIGN_AUDIT_COMPARE_PLAN: "tester-main-plan-20260829-100000.md",
            DESIGN_AUDIT_COMPARE_FINALIZED: "dashboard-html",
        });
        const auditDir = created.auditDir as string;
        const screenshot = join(auditDir, "screenshots", "before-375x900.png");
        const afterScreenshot = join(auditDir, "screenshots", "after-375x900.png");
        mkdirSync(join(auditDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, png(375, 900));
        writeFileSync(afterScreenshot, png(375, 900));
        expect(command(fx, ["audit", "add-screenshot"], {
            DESIGN_AUDIT_DIR: auditDir,
            DESIGN_AUDIT_SCREENSHOT_ID: "before-375x900",
            DESIGN_AUDIT_SCREENSHOT_PHASE: "before",
            DESIGN_AUDIT_SCREENSHOT: screenshot,
            DESIGN_AUDIT_WIDTH: "375",
            DESIGN_AUDIT_HEIGHT: "900",
        })).toMatchObject({changed: true});
        expect(command(fx, ["audit", "add-screenshot"], {
            DESIGN_AUDIT_DIR: auditDir,
            DESIGN_AUDIT_SCREENSHOT_ID: "after-375x900",
            DESIGN_AUDIT_SCREENSHOT_PHASE: "after",
            DESIGN_AUDIT_SCREENSHOT: afterScreenshot,
            DESIGN_AUDIT_WIDTH: "375",
            DESIGN_AUDIT_HEIGHT: "900",
        })).toMatchObject({changed: true});
        const report = join(fx.root, "audit-report.md");
        writeFileSync(report, "# Design Audit\n\nNo blocking findings.\n");
        expect(command(fx, ["audit", "finalize"], {
            DESIGN_AUDIT_DIR: auditDir,
            DESIGN_AUDIT_REPORT: report,
            DESIGN_AUDIT_SUMMARY: "No blocking findings",
        })).toMatchObject({status: "finalized", auditId: "dashboard-review"});
        expect(command(fx, ["audit", "read"], {DESIGN_AUDIT_DIR: auditDir}))
            .toMatchObject({
                status: "finalized",
                screenshots: [
                    expect.objectContaining({phase: "before", width: 375}),
                    expect.objectContaining({phase: "after", width: 375}),
                ],
            });
        expect(command(fx, ["audit", "list"])).toMatchObject({audits: [
            expect.objectContaining({
                auditDir,
                audit: expect.objectContaining({
                    auditId: "dashboard-review",
                    status: "finalized",
                    reportPath: join(auditDir, "report.md"),
                }),
            }),
        ]});
    });
});
