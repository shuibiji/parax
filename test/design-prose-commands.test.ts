/**
 * @fileoverview 执行设计产物中的生成命令并验证真实 CLI 交接
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];

type Fixture = {
    root: string;
    repo: string;
    home: string;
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
        home,
        stateRoot,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            PARAX_ROOT: ROOT,
            SLUG: "owner-repo",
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
        .filter((body) => body.includes(marker));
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
    test("Shotgun create, import, approval, and Taste commands execute as generated", () => {
        const fx = fixture();
        const text = product("skills/design-shotgun/SKILL.md");
        const created = json(run(fx, substitute(block(text, "parax-design.ts run create"), {
            "<screen-or-coherent-screen-set>": "Dashboard",
            "<frozen-branch>": "main",
            "<approved-run|image|prototype|description>": "description",
            "<exact-input-identity>": "Compact dashboard directions",
            "<unique-image-run-id>": "shotgun-command-run",
        })));
        const runDir = created.runDir as string;
        const image = join(fx.root, "approved.png");
        writeFileSync(image, TINY_PNG);
        json(run(fx, substitute(block(text, "parax-design.ts image import"), {
            "<run-dir-from-create>": runDir,
            "<A|B|C>": "A",
            "<exact-imagegen-result-path>": image,
            "<pass|fail|unchecked>": "pass",
            "<concrete-problems-or-empty>": "",
        })));
        const renderCommand = block(text, "parax-design.ts board render")
            .split("\nDESIGN_HTML=", 1)[0]!;
        json(run(fx, substitute(renderCommand, {
            "<run-dir>": runDir,
            "<comparison-title>": "Dashboard directions",
        })));
        const evidence = JSON.stringify({
            fonts: {approved: ["Satoshi"], rejected: []},
            colors: {approved: ["teal"], rejected: []},
            layouts: {approved: ["dense grid"], rejected: []},
            aesthetics: {approved: ["industrial"], rejected: []},
        });
        json(run(fx, substitute(block(text, "parax-design.ts run approve"), {
            "<run-dir>": runDir,
            "<A|B|C>": "A",
            "<confirmed-feedback-summary>": "Use the compact dashboard",
            "<complete fonts/colors/layouts/aesthetics JSON>": evidence,
        })));
        const tasteLine = text.split("\n").find((line) => line.includes("parax-design.ts taste show"));
        expect(tasteLine).toBeDefined();
        const taste = json(run(fx, tasteLine!.match(/bun \$\{PARAX_ROOT\}\/bin\/parax-design\.ts taste show/)![0]));
        expect(taste).toMatchObject({
            history: [expect.objectContaining({sourceRunId: "shotgun-command-run", sourceKind: "shotgun"})],
        });
    });

    test("HTML inlining, finalization, dependency reads, and project installation execute as generated", () => {
        const fx = fixture();
        const htmlText = product("skills/design-html/SKILL.md");
        const created = json(run(fx, substitute(block(htmlText, "parax-design.ts run create"), {
            "<one-page-name>": "Dashboard",
            "<frozen-branch>": "main",
            "<plan|approved-run|image|prototype|description>": "description",
            "<exact-source-identity>": "Dashboard prototype",
            "<unique-run-id>": "html-command-run",
        })));
        const runDir = created.runDir as string;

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
        json(run(fx, substitute(block(htmlText, "parax-design.ts finalized write"), {
            "<exact-run-dir>": runDir,
            "<source-type-from-session>": "description",
            "<source-value-from-session>": "Dashboard prototype",
            "<validated-staged-output>": staged,
            "<html|tsx|svelte|vue>": "tsx",
        })));

        const implement = product("skills/implement/SKILL.md");
        const dependencies = run(fx, substitute(block(implement, "parax-design.ts finalized dependencies"), {
            "<exact-run-dir>": runDir,
        }));
        expect(dependencies.status, dependencies.stderr).toBe(0);
        expect(dependencies.stdout).toContain('{"@chenglou/pretext":"0.0.8"}');

        const target = join(fx.repo, "src", "dashboard.tsx");
        mkdirSync(join(fx.repo, "src"));
        writeFileSync(target, "export const dashboard = true;\n");
        writeFileSync(join(fx.repo, "package.json"), '{"name":"fixture","private":true}\n');
        writeFileSync(join(fx.repo, "package-lock.json"), '{"name":"fixture","lockfileVersion":3,"packages":{"":{"name":"fixture"}}}\n');
        const bin = join(fx.root, "bin");
        mkdirSync(bin);
        const npm = join(bin, "npm");
        writeFileSync(npm, `#!/usr/bin/env bun\nimport {readFileSync,writeFileSync} from "node:fs";\nconst pkg=JSON.parse(readFileSync("package.json","utf8"));\npkg.dependencies={...(pkg.dependencies??{}),"@chenglou/pretext":"0.0.8"};\nwriteFileSync("package.json",JSON.stringify(pkg)+"\\n");\nwriteFileSync("package-lock.json",JSON.stringify({name:"fixture",lockfileVersion:3,packages:{"":{name:"fixture",dependencies:{"@chenglou/pretext":"0.0.8"}},"node_modules/@chenglou/pretext":{version:"0.0.8"}}})+"\\n");\n`);
        chmodSync(npm, 0o755);
        const installed = run(fx, substitute(block(implement, "parax-pretext-install.ts install"), {
            "<existing-target-file-or-owning-package-dir>": target,
        }), {PATH: `${bin}:${process.env.PATH ?? ""}`});
        expect(installed.status, installed.stderr).toBe(0);
        expect(JSON.parse(readFileSync(join(fx.repo, "package.json"), "utf8"))).toMatchObject({
            dependencies: {"@chenglou/pretext": "0.0.8"},
        });
    });

    test("audit creation, real Browser capture, screenshot registration, finalization, and listing execute as generated", async () => {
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
            env: {...process.env, PORT: String(port)},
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

            const created = json(run(fx, substitute(block(text, "parax-design.ts audit create"), {
                "<stable-audit-id>": "dashboard-audit",
                "<exact-running-url>": targetUrl,
                "<optional-plan-basename>": "tester-main-plan-20260829-100000.md",
                "<one-approved-run-id-or-empty>": "",
                "<optional-finalized-run-id>": "html-command-run",
            })));
            const auditDir = created.auditDir as string;
            const captured = run(fx, substitute(block(text, "DESIGN_AUDIT_VIEWPORT"), {
                "<exact-running-url>": targetUrl,
                "<audit-dir>": auditDir,
            }));
            expect(captured.status, `${captured.stdout}\n${captured.stderr}`).toBe(0);
            const screenshot = join(auditDir, "screenshots", "evidence-375x900.png");
            expect(existsSync(screenshot)).toBe(true);
            json(run(fx, substitute(block(text, "parax-design.ts audit add-screenshot"), {
                "<audit-dir>": auditDir,
                "<stable-screenshot-id>": "evidence-375x900",
                "<evidence|before|after>": "evidence",
                "<viewport-width>": "375",
                "<viewport-height>": "900",
            })));
            const report = join(fx.root, "report.md");
            writeFileSync(report, "# Design Audit\n\nNo blocking findings.\n");
            json(run(fx, substitute(block(text, "parax-design.ts audit finalize"), {
                "<audit-dir>": auditDir,
                "<staged-report.md>": report,
                "<nonempty-summary>": "No blocking findings",
            })));

            const reviewText = product("skills/review/SKILL.md");
            const listCommand = reviewText.match(
                /`(bun \$\{PARAX_ROOT\}\/bin\/parax-design\.ts audit list)`/,
            )?.[1];
            expect(listCommand).toBeDefined();
            const listed = json(run(fx, listCommand!));
            expect(listed).toMatchObject({audits: [
                expect.objectContaining({
                    auditDir,
                    audit: expect.objectContaining({auditId: "dashboard-audit", status: "finalized"}),
                }),
            ]});
        } finally {
            run(fx, `bun \${PARAX_ROOT}/bin/parax-browser.ts stop --force`);
            server.kill("SIGKILL");
            await server.exited;
        }
    }, 60_000);
});
