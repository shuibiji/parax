/**
 * @fileoverview 执行设计产物中的生成命令并验证真实 CLI 交接
 */
import {readImageMetadata} from "../lib/image-metadata.ts";
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];

type Fixture = {
    root: string;
    repo: string;
    stateRoot: string;
    env: Record<string, string>;
};

/**
 * 创建隔离的设计命令夹具
 * @returns 命令夹具
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-design-prose-commands-"));
    roots.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    const stateRoot = join(root, "state");
    mkdirSync(repo);
    mkdirSync(home);
    return {
        root,
        repo,
        stateRoot,
        env: {
            ...process.env,
            HOME: home,
            TMPDIR: root,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_ROOT: ROOT,
            SLUG: "owner-repo",
            PARAX_PROJECT_SLUG: "owner-repo",
        },
    };
}

/**
 * 读取仓库内产物
 * @param relative 仓库相对路径
 * @returns 文件正文
 */
function product(relative: string): string {
    return readFileSync(join(ROOT, relative), "utf8");
}

/**
 * 提取唯一包含标记的 Bash 块
 * @param text 产物正文
 * @param marker 命令标记
 * @returns Bash 正文
 */
function block(text: string, marker: string): string {
    const matches = [...text.matchAll(/```bash\n([\s\S]*?)\n```/g)]
        .map((match) => match[1]!)
        .filter((body) => body.replace(/(parax-[\w-]+\.ts)"/g, "$1").includes(marker));
    expect(matches, `expected one generated Bash block for ${marker}`).toHaveLength(1);
    return matches[0]!;
}

/**
 * 替换生产命令中的占位符
 * @param source 原始命令
 * @param values 占位符映射
 * @returns 可执行命令
 */
function substitute(source: string, values: Record<string, string>): string {
    let result = source;
    for (const [from, to] of Object.entries(values)) {
        result = result.replaceAll(from, to);
    }
    expect(result).not.toMatch(/<[^>]+>/);
    return result;
}

/**
 * 在夹具仓库运行 Bash 命令
 * @param fx 命令夹具
 * @param command Bash 正文
 * @param env 环境变量覆盖值
 * @returns 子进程结果
 */
function run(fx: Fixture, command: string, env: Record<string, string> = {}) {
    const result = Bun.spawnSync(["bash", "-c", command], {
        cwd: fx.repo,
        env: {...fx.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        status: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 解析成功命令的 JSON 输出
 * @param result 子进程结果
 * @returns JSON 对象
 */
function json(result: ReturnType<typeof run>): Record<string, unknown> {
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return JSON.parse(result.stdout.trim().split("\n").at(-1)!) as Record<string, unknown>;
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("generated Design prose commands", () => {
    test("HTML inlining, finalization, and project installation execute as generated", () => {
        const fx = fixture();
        const htmlText = product("skills/design-html/SKILL.md");
        expect(Bun.spawnSync(["git", "init", "-q", "-b", "main", fx.repo]).exitCode).toBe(0);
        const prepared = json(run(fx, substitute(block(htmlText, "parax-design.ts finalized prepare"), {
            "<screen-id>": "dashboard",
        })));
        const designDir = prepared.designDir as string;

        const template = join(fx.root, "template.html");
        const standalone = join(fx.root, "standalone.html");
        writeFileSync(template, "<!doctype html><title>Dashboard</title><!-- PARAX_PRETEXT_BUNDLE -->\n");
        const inline = run(fx, substitute(block(htmlText, "parax-design-html.ts inline"), {
            "<template.html>": template,
            "<staged-finalized.html>": standalone,
        }));
        expect(inline.status, inline.stderr).toBe(0);
        expect(readFileSync(standalone, "utf8")).toContain('data-parax-pretext="0.0.8"');

        const staged = join(fx.root, "dashboard.tsx");
        writeFileSync(staged, "export function Dashboard() { return <main>Dashboard</main>; }\n");
        const input = join(fx.root, "input.json");
        writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null,
            mode: "freeform", pretext_tier: "Simple layout", framework: "react", iterations: 0, screen: "dashboard"}));
        const written = json(run(fx, substitute(block(htmlText, "parax-design.ts finalized write"), {
            "<input.json>": input,
            "<validated-staged-output>": staged,
        }), {DESIGN_DIR: designDir}));
        expect(written).toMatchObject({designDir, metadata: {framework: "react", html_file: join(designDir, "finalized.tsx")},
            content: "export function Dashboard() { return <main>Dashboard</main>; }\n"});

        const target = join(fx.repo, "src", "dashboard.tsx");
        mkdirSync(join(fx.repo, "src"));
        writeFileSync(target, "export const dashboard = true;\n");
        writeFileSync(join(fx.repo, "package.json"), '{"name":"fixture","private":true}\n');
        writeFileSync(join(fx.repo, "package-lock.json"), '{"name":"fixture","lockfileVersion":3,"packages":{"":{"name":"fixture"}}}\n');
        const bin = join(fx.root, "bin");
        mkdirSync(bin);
        const npm = join(bin, "npm");
        writeFileSync(npm, `#!/usr/bin/env bun\nimport {mkdirSync,readFileSync,writeFileSync} from "node:fs";\nmkdirSync("node_modules/@chenglou/pretext",{recursive:true});\nwriteFileSync("node_modules/@chenglou/pretext/package.json",JSON.stringify({name:"@chenglou/pretext",version:"0.0.8",main:"index.js"}));\nwriteFileSync("node_modules/@chenglou/pretext/index.js","exports.prepare = () => {};");\nconst pkg=JSON.parse(readFileSync("package.json","utf8"));\npkg.dependencies={...(pkg.dependencies??{}),"@chenglou/pretext":"0.0.8"};\nwriteFileSync("package.json",JSON.stringify(pkg)+"\\n");\nwriteFileSync("package-lock.json",JSON.stringify({name:"fixture",lockfileVersion:3,packages:{"":{name:"fixture",dependencies:{"@chenglou/pretext":"0.0.8"}},"node_modules/@chenglou/pretext":{version:"0.0.8"}}})+"\\n");\n`);
        chmodSync(npm, 0o755);
        const implement = product("skills/implement/SKILL.md");
        const installed = run(fx, substitute(block(implement, "parax-pretext-install.ts install"), {
            "<existing-target-file-or-owning-package-dir>": target,
        }), {PATH: `${bin}:${process.env.PATH ?? ""}`});
        expect(installed.status, installed.stderr).toBe(0);
        expect(JSON.parse(readFileSync(join(fx.repo, "package.json"), "utf8"))).toMatchObject({
            dependencies: {"@chenglou/pretext": "0.0.8"},
        });
    });

    test("Review reads the exact selected finalized directory without a run ID", () => {
        const fx = fixture();
        expect(Bun.spawnSync(["git", "init", "-q", "-b", "main", fx.repo]).exitCode).toBe(0);
        const html = product("skills/design-html/SKILL.md");
        const review = product("skills/design-review/SKILL.md");
        const designDir = json(run(fx, substitute(block(html, "parax-design.ts finalized prepare"), {
            "<screen-id>": "dashboard",
        }))).designDir as string;
        const staged = join(fx.root, "page.html");
        const input = join(fx.root, "input.json");
        const content = "<!doctype html><title>Dashboard</title>\n";
        writeFileSync(staged, content);
        writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null,
            mode: "freeform", pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "dashboard"}));
        const written = json(run(fx, substitute(block(html, "parax-design.ts finalized write"), {
            "<input.json>": input, "<validated-staged-output>": staged,
        }), {DESIGN_DIR: designDir}));
        const selected = json(run(fx, substitute(block(review, "parax-design.ts finalized read"), {
            "<exact-design-dir>": designDir,
        })));
        expect(selected).toEqual(written);
        expect(selected).toMatchObject({designDir, content, metadata: {html_file: join(designDir, "finalized.html")}});
    });

    test("report creation, real Browser capture, finding, baseline, and final readback execute as generated", async () => {
        const fx = fixture();
        const text = product("skills/design-review/SKILL.md");
        const portProbe = Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            /**
             * 返回端口探测响应
             * @returns 探测响应
             */
            fetch: () => new Response("probe")
        });
        const port = portProbe.port;
        portProbe.stop(true);
        const server = Bun.spawn([
            process.execPath,
            "--eval",
            `Bun.serve({hostname:"127.0.0.1",port:Number(process.env.PORT),fetch:()=>new Response("<!doctype html><title>Audit Fixture</title><main><button>Continue</button></main>",{headers:{"content-type":"text/html"}})});await new Promise(()=>undefined);`,
        ], {
            env: {...fx.env, PORT: String(port)},
            stdout: "ignore",
            stderr: "pipe",
        });
        const targetUrl = `http://127.0.0.1:${port}`;
        try {
            let ready = false;
            for (let attempt = 0; attempt < 100; attempt++) {
                try {
                    const response = await fetch(targetUrl);
                    if (response.ok) {
                        ready = true;
                        break;
                    }
                } catch {
                    // 重试尚未就绪的本地服务
                }
                await Bun.sleep(20);
            }
            expect(ready).toBe(true);

            const scope = join(fx.root, "scope.json");
            writeFileSync(scope, JSON.stringify({url: targetUrl, mode: "Full", pages: [`${targetUrl}/`], references: [], limitations: "Generated-command fixture; browser capture is real, phase text and grades are synthetic"}));
            const created = json(run(fx, substitute(block(text, "parax-design.ts audit report-create"), {
                "<scope-input.json>": scope,
            })));
            const reportPath = created.reportPath as string;
            const reportDir = join(reportPath, "..");
            const navigation = run(fx, substitute(block(text, 'parax-browser.ts goto "<exact-running-url>"'), {"<exact-running-url>": targetUrl}));
            expect(navigation.status, navigation.stderr).toBe(0);
            const captured = run(fx, substitute(block(text, "DESIGN_AUDIT_VIEWPORT"), {
                "<report-dir>": reportDir,
                "<unique-report-page-state>": "fixture-home-initial",
            }));
            expect(captured.status, `${captured.stdout}\n${captured.stderr}`).toBe(0);
            const screenshot = join(reportDir, "screenshots", "fixture-home-initial-375x812.png");
            for (const [viewport, width] of [["375x812", 375], ["768x1024", 768], ["1280x720", 1280]] as const) {
                const path = join(reportDir, "screenshots", `fixture-home-initial-${viewport}.png`);
                expect(readImageMetadata(path)).toMatchObject({mimeType: "image/png", width});
            }

            const findingInput = join(fx.root, "finding.json");
            writeFileSync(findingInput, JSON.stringify({title: "Button spacing", impact: "polish", category: "spacing",
                page: targetUrl, evidence: [join(reportDir, "screenshots", "missing.png")],
                observation: "Spacing is uneven", recommendation: "Align the button"}));
            const missingEvidence = run(fx, substitute(block(text, "parax-design.ts audit report-finding"), {
                "<report-path>": reportPath, "<FINDING-NNN>": "FINDING-001", "<finding-input.json>": findingInput,
            }));
            expect(missingEvidence.status).toBe(1);
            expect(missingEvidence.stderr).toContain("ENOENT");
            expect(missingEvidence.stderr).toContain(join(reportDir, "screenshots", "missing.png"));
            writeFileSync(findingInput, JSON.stringify({title: "Button spacing", impact: "polish", category: "spacing",
                page: targetUrl, evidence: [screenshot], observation: "Spacing is uneven", recommendation: "Align the button"}));
            const finding = json(run(fx, substitute(block(text, "parax-design.ts audit report-finding"), {
                "<report-path>": reportPath, "<FINDING-NNN>": "FINDING-001", "<finding-input.json>": findingInput,
            })));
            expect((finding.findings as Array<{id: string}>)[0]?.id).toBe("FINDING-001");
            const sectionInput = join(fx.root, "section.json");
            writeFileSync(sectionInput, JSON.stringify({body: "Synthetic First Impression input for generated-command testing"}));
            const first = json(run(fx, substitute(block(text, 'parax-design.ts audit report-section "<report-path>" "<completed-section>"'), {
                "<report-path>": reportPath, "<completed-section>": "First Impression", "<section-input.json>": sectionInput,
            })));
            const sections = first.sections as Record<string, string>;
            const stages = ["Inferred Design System", "Interaction Flows", "Cross-Page Consistency"]
                .map((section) => `## ${section}\n\nSynthetic ${section} input for generated-command testing`);
            const content = ["# Design Audit", "## Scope", sections.Scope, "## First Impression", sections["First Impression"],
                ...stages, "## Findings", sections.Findings, "## Quick Wins", "Synthetic Quick Wins input for generated-command testing\n"];
            projectRows(join(fx.stateRoot, "projects/owner-repo"), "UPDATE parax_designs SET content = ? WHERE kind = 'audit'", content.join("\n\n"));
            const grades = Object.fromEntries(["hierarchy", "typography", "spacing", "color", "interaction",
                "responsive", "content", "aiSlop", "motion", "performance"].map((key) => [key, "B"]));
            const scoresInput = join(fx.root, "scores.json");
            writeFileSync(scoresInput, JSON.stringify({designScore: "B", aiSlopScore: "B", categoryGrades: grades,
                rationale: "Synthetic baseline grades for generated-command testing"}));
            json(run(fx, substitute(block(text, "parax-design.ts audit report-scores \"<report-path>\" baseline"), {
                "<report-path>": reportPath, "<scores-input.json>": scoresInput,
            })));
            const baseline = json(run(fx, substitute(block(text, "parax-design.ts audit baseline-write"), {
                "<report-path>": reportPath,
            })));
            expect(baseline.baseline).toMatchObject({designScore: "B"});
            const oldBaseline = json(run(fx, substitute(block(text, "parax-design.ts audit baseline-read"), {
                "<selected-baseline-path>": baseline.path as string,
            })));
            expect(oldBaseline).toMatchObject({designScore: "B", findings: [{id: "FINDING-001"}]});
            const incomplete = run(fx, substitute(block(text, "parax-design.ts audit report-finalize"), {
                "<report-path>": reportPath,
            }));
            expect(incomplete.status).toBe(1);
            expect(incomplete.stderr.trim()).toBe("parax-design: design report finding lacks an actual disposition: FINDING-001");
            writeFileSync(findingInput, JSON.stringify({fixStatus: "deferred", fixResult: "Not approved for source edits"}));
            const patched = json(run(fx, substitute(block(text, "parax-design.ts audit report-finding"), {
                "<report-path>": reportPath, "<FINDING-NNN>": "FINDING-001", "<finding-input.json>": findingInput,
            })));
            expect((patched.findings as Array<{evidence: string[]}>)[0]?.evidence).toEqual([screenshot]);
            writeFileSync(scoresInput, JSON.stringify({designScore: "A", aiSlopScore: "A", categoryGrades: grades,
                rationale: "Synthetic final grades for generated-command testing"}));
            const finalScores = json(run(fx, substitute(block(text, "parax-design.ts audit report-scores \"<report-path>\" final"), {
                "<report-path>": reportPath, "<final-scores-input.json>": scoresInput,
            })));
            expect(finalScores.scores).toMatchObject({baseline: {designScore: "B"}, final: {designScore: "A"}});
            const finalized = json(run(fx, substitute(block(text, "parax-design.ts audit report-finalize"), {
                "<report-path>": reportPath,
            })));
            expect(finalized.reportPath).toBe(reportPath);
            const reader = product("skills/review/SKILL.md").match(/`(bun "\$\{PARAX_ROOT\}\/bin\/parax-design\.ts" audit report-read "\$REPORT")`/);
            expect(reader).not.toBeNull();
            const readback = json(run(fx, reader![1]!, {REPORT: reportPath}));
            expect(readback.content).toBe(finalized.content);
            expect(readback.content).toContain("### FINDING-001\n\n- Title: Button spacing");
            expect(readback.sections).toMatchObject({"Summary": expect.stringContaining("Deferred findings: 1")});
            expect(readback.findings).toMatchObject([{id: "FINDING-001", title: "Button spacing", evidence: [screenshot],
                fixStatus: "deferred", fixResult: "Not approved for source edits"}]);
            expect(readback.scores).toMatchObject({baseline: {designScore: "B", aiSlopScore: "B", categoryGrades: grades},
                final: {designScore: "A", aiSlopScore: "A", categoryGrades: grades}});
            expect(finalized.indexPath).toMatch(/-head-design-audit-\d{8}-\d{6}\.md$/);
            expect(projectRows(join(fx.stateRoot, "projects/owner-repo"), "SELECT content FROM parax_designs WHERE kind = 'audit_index'"))
                .toEqual([{content: `1 findings; 0 verified, 0 best-effort, 0 reverted; 1 deferred; Design B → A; AI Slop B → A\n\nReport: ${reportPath}\n`}]);
        } finally {
            try {
                const stop = run(fx, 'bun "${PARAX_ROOT}/bin/parax-browser.ts" stop --force');
                expect(stop.status, stop.stderr).toBe(0);
            } finally {
                server.kill("SIGKILL");
                await server.exited;
            }
        }
    }, 60_000);
});
