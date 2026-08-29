/**
 * @fileoverview 验证设计 CLI 的运行、看板和设计系统产物合同
 */
import {createHash} from "node:crypto";
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {generateDesignBoardHtml} from "../lib/design-board.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];

/**
 * 创建隔离的设计 CLI 夹具
 * @returns 夹具路径和环境变量
 */
function fixture(): {root: string; stateRoot: string; env: Record<string, string>} {
    const root = mkdtempSync(join(tmpdir(), "parax-design-cli-v2-"));
    roots.push(root);
    return {
        root,
        stateRoot: join(root, "state"),
        env: {
            ...process.env,
            HOME: join(root, "home"),
            PARAX_STATE_ROOT: join(root, "state"),
            SLUG: "owner-repo",
        },
    };
}

/**
 * 运行设计 CLI
 * @param fx 设计夹具
 * @param args CLI 参数
 * @param env 环境变量覆盖值
 * @returns 子进程结果
 */
function run(fx: ReturnType<typeof fixture>, args: string[], env: Record<string, string> = {}) {
    const child = Bun.spawnSync([process.execPath, CLI, ...args], {
        cwd: fx.root,
        env: {...fx.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 运行设计 CLI 并解析成功 JSON
 * @param fx 设计夹具
 * @param args CLI 参数
 * @param env 环境变量覆盖值
 * @returns JSON 对象
 */
function json(fx: ReturnType<typeof fixture>, args: string[], env: Record<string, string> = {}): Record<string, unknown> {
    const value = run(fx, args, env);
    expect(value.exitCode, `${value.stdout}\n${value.stderr}`).toBe(0);
    return JSON.parse(value.stdout) as Record<string, unknown>;
}

/**
 * 构建规范设计系统正文
 * @param project 项目名称
 * @returns 设计系统 Markdown
 */
function design(project: string): string {
    return [
        `# Design System — ${project}`,
        "",
        "## Product Context",
        "- **What this is:** Local dashboard",
        "",
        "## Aesthetic Direction",
        "- **Direction:** Industrial/Utilitarian",
        "",
        "## Typography",
        "- **Display/Hero:** Satoshi",
        "",
        "## Color",
        "- **Primary:** #0F766E",
        "",
        "## Spacing",
        "- **Base unit:** 4px",
        "",
        "## Layout",
        "- **Grid:** 12 columns",
        "",
        "## Motion",
        "- **Approach:** Minimal-functional",
        "",
        "## Decisions Log",
        "| Date | Decision | Rationale |",
        "|------|----------|-----------|",
        "| 2026-08-24 | Initial system | Approved consultation |",
        "",
    ].join("\n");
}

/**
 * 构建设计系统临时语义输入
 * @param project 项目名称
 * @returns 闭合语义输入
 */
function designInput(project: string): Record<string, unknown> {
    return {
        project,
        product_context: "- **What this is:** Local dashboard",
        aesthetic_direction: "- **Direction:** Industrial/Utilitarian",
        typography: "- **Display/Hero:** Satoshi",
        color: "- **Primary:** #0F766E",
        spacing: "- **Base unit:** 4px",
        layout: "- **Grid:** 12 columns",
        motion: "- **Approach:** Minimal-functional",
        decision: {
            date: "2026-08-24",
            decision: "Initial system",
            rationale: "Approved consultation",
        },
    };
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("design CLI v2", () => {
    test("creates standalone runs only with an exact kind and input descriptor", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Dashboard",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Explore a compact dashboard",
            DESIGN_RUN_ID: "standalone-shotgun",
        });
        expect(created.session).toMatchObject({
            version: 2,
            kind: "shotgun",
            input: {type: "description", value: "Explore a compact dashboard"},
            plan: null,
        });

        const rejected = run(fx, ["run", "create"], {
            DESIGN_SCREEN: "Missing input",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_RUN_ID: "missing-input",
        });
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr).toMatch(/DESIGN_INPUT/i);
    });

    test("keeps the current plan-bound invocation exact", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Checkout",
            DESIGN_BRANCH: "feature/checkout",
            DESIGN_PLAN: "tester-main-plan-20260829-100000.md",
            DESIGN_RUN_ID: "plan-review-run",
        });
        expect(created.session).toMatchObject({
            kind: "plan-review",
            input: {type: "plan", value: "tester-main-plan-20260829-100000.md"},
            plan: "tester-main-plan-20260829-100000.md",
        });
    });

    test("lists and shows validated identities without selecting the newest run", () => {
        const fx = fixture();
        for (const [id, screen] of [["first-run", "First"], ["second-run", "Second"]] as const) {
            json(fx, ["run", "create"], {
                DESIGN_SCREEN: screen,
                DESIGN_BRANCH: "main",
                DESIGN_KIND: "consultation",
                DESIGN_INPUT_TYPE: "description",
                DESIGN_INPUT_VALUE: `${screen} direction`,
                DESIGN_RUN_ID: id,
            });
        }
        const listed = json(fx, ["run", "list"]) as {runs: Array<{session: {runId: string}}>};
        expect(listed.runs.map((item) => item.session.runId)).toEqual(["first-run", "second-run"]);
        const shown = json(fx, ["run", "show"], {DESIGN_RUN_ID: "first-run"});
        expect(shown.session).toMatchObject({runId: "first-run", screen: "First"});
        const missing = run(fx, ["run", "show"], {DESIGN_RUN_ID: "not-present"});
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr).toMatch(/not found/i);
    });

    test("reuses an identical board render and rejects a changed explicit revision", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Dashboard",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Explore dashboard directions",
            DESIGN_RUN_ID: "repeatable-board",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "variant.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });

        const orphanHtml = join(runDir, "design-board.html");
        writeFileSync(orphanHtml, "<!doctype html><title>Interrupted render</title>\n");
        const first = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Dashboard directions",
        });
        const html = first.html as string;
        expect(html).toBe(orphanHtml);
        const metadataPath = join(runDir, "design-board.json");
        const htmlBefore = readFileSync(html, "utf8");
        const metadataBefore = readFileSync(metadataPath, "utf8");
        expect(htmlBefore).toEndWith("\n");
        expect(htmlBefore).not.toEndWith("\n\n");
        expect(htmlBefore).not.toContain("\r");
        const expectedMetadata = {
            version: 2,
            html,
            htmlSha256: createHash("sha256").update(htmlBefore).digest("hex"),
            htmlBytes: Buffer.byteLength(htmlBefore),
            runId: "repeatable-board",
            revision: 1,
            title: "Dashboard directions",
            capabilityToken: first.capabilityToken,
            variants: [{
                label: "A",
                imagePath: join(runDir, "variant-A.png"),
                mimeType: "image/png",
                imageSha256: createHash("sha256").update(TINY_PNG).digest("hex"),
                imageBytes: TINY_PNG.byteLength,
            }],
        };
        expect(JSON.parse(metadataBefore)).toEqual(expectedMetadata);
        expect(metadataBefore).toBe(`${JSON.stringify(expectedMetadata, null, 2)}\n`);
        const repeated = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Dashboard directions",
        });
        expect(repeated).toEqual(first);
        expect(readFileSync(html, "utf8")).toBe(htmlBefore);
        expect(readFileSync(metadataPath, "utf8")).toBe(metadataBefore);

        rmSync(html);
        const recovered = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Dashboard directions",
        });
        expect(recovered).toEqual(first);
        expect(readFileSync(html, "utf8")).toBe(htmlBefore);
        expect(readFileSync(metadataPath, "utf8")).toBe(metadataBefore);

        const conflict = run(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_REVISION: String(first.revision),
            DESIGN_TITLE: "Changed title",
        });
        expect(conflict.exitCode).toBe(1);
        expect(conflict.stderr).toMatch(/board.*conflict/i);
    });

    test("serializes concurrent identical board renders into one revision", async () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Concurrent",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Render one board from concurrent retries",
            DESIGN_RUN_ID: "concurrent-board",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "concurrent.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });

        const children = [0, 1].map(() => Bun.spawn(
            [process.execPath, CLI, "board", "render"],
            {
                cwd: fx.root,
                env: {
                    ...fx.env,
                    DESIGN_RUN_DIR: runDir,
                    DESIGN_TITLE: "Concurrent board",
                },
                stdout: "pipe",
                stderr: "pipe",
            },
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
            runId: "concurrent-board",
            revision: 1,
            labels: ["A"],
        });
        expect(JSON.parse(readFileSync(join(runDir, "session.json"), "utf8"))).toMatchObject({
            status: "board_ready",
            revision: 1,
        });
        expect(JSON.parse(readFileSync(join(runDir, "design-board.json"), "utf8")))
            .toMatchObject({
                runId: "concurrent-board",
                revision: 1,
                capabilityToken: outputs[0]!.capabilityToken,
            });
    });

    test("recovers a changed render interrupted between HTML and metadata publication", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Recovery",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Recover an interrupted board replacement",
            DESIGN_RUN_ID: "interrupted-board",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "recovery.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });
        const first = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Original board",
        });
        const metadataPath = join(runDir, "design-board.json");
        const stored = JSON.parse(readFileSync(metadataPath, "utf8")) as {
            html: string;
            capabilityToken: string;
            variants: Array<{
                label: string;
                imagePath: string;
                mimeType: "image/png" | "image/jpeg" | "image/webp";
            }>;
        };
        const interruptedHtml = generateDesignBoardHtml({
            title: "Recovered board",
            runId: "interrupted-board",
            revision: 2,
            capabilityToken: stored.capabilityToken,
            variants: stored.variants,
        });
        writeFileSync(stored.html, interruptedHtml);

        const recovered = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Recovered board",
        });
        expect(recovered).toEqual({
            html: stored.html,
            runId: "interrupted-board",
            revision: 2,
            labels: ["A"],
            capabilityToken: first.capabilityToken,
        });
        const recoveredMetadata = readFileSync(metadataPath, "utf8");
        expect(recoveredMetadata).toEndWith("\n");
        expect(recoveredMetadata).not.toEndWith("\n\n");
        expect(recoveredMetadata).not.toContain("\r");
        expect(JSON.parse(recoveredMetadata)).toMatchObject({
            revision: 2,
            title: "Recovered board",
            capabilityToken: first.capabilityToken,
        });
    });

    test("publishes only through the strict persisted board identity", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Publish",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Publish a validated board",
            DESIGN_RUN_ID: "strict-board-publish",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "publish.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });

        const missing = run(fx, ["board", "publish"], {DESIGN_RUN_DIR: runDir});
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr).toMatch(/render metadata.*missing/i);

        json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Strict publication",
        });
        const metadataPath = join(runDir, "design-board.json");
        const malformed = readFileSync(metadataPath, "utf8").slice(0, -1);
        writeFileSync(metadataPath, malformed);
        const rejected = run(fx, ["board", "publish"], {DESIGN_RUN_DIR: runDir});
        expect(rejected.exitCode).toBe(1);
        expect(rejected.stderr).toMatch(/non-canonical render metadata/i);
        expect(readFileSync(metadataPath, "utf8")).toBe(malformed);
    });

    test("rejects damaged board identity without rewriting durable evidence", () => {
        const fx = fixture();
        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Audit",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Audit board identity",
            DESIGN_RUN_ID: "closed-board",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "closed.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });
        const rendered = json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Closed board",
        });
        const html = rendered.html as string;
        const metadataPath = join(runDir, "design-board.json");
        const originalHtml = readFileSync(html, "utf8");
        const originalMetadata = readFileSync(metadataPath, "utf8");
        const accepted: string[] = [];
        const rewritten: string[] = [];

        const tamperedHtml = `${originalHtml}\n<!-- changed -->\n`;
        writeFileSync(html, tamperedHtml);
        const tamperedResult = run(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Closed board",
        });
        if (tamperedResult.exitCode === 0) {
            accepted.push("html-bytes");
        }
        if (readFileSync(html, "utf8") !== tamperedHtml) {
            rewritten.push("html-bytes");
        }
        writeFileSync(html, originalHtml);
        writeFileSync(metadataPath, originalMetadata);

        const outside = join(fx.root, "outside-board.html");
        const mutations: Array<{
            label: string;
            mutate: (value: Record<string, unknown>) => void;
        }> = [
            {
                label: "top-level-field",
                mutate: (value) => {
                    value.unexpected = true;
                },
            },
            {
                label: "legacy-version",
                mutate: (value) => {
                    value.version = 1;
                },
            },
            {
                label: "html-digest",
                mutate: (value) => {
                    value.htmlSha256 = "0".repeat(64);
                },
            },
            {
                label: "html-length",
                mutate: (value) => {
                    value.htmlBytes = 1;
                },
            },
            {
                label: "external-html-path",
                mutate: (value) => {
                    value.html = outside;
                },
            },
            {
                label: "unsafe-capability-token",
                mutate: (value) => {
                    value.capabilityToken = "</script><script>alert(1)</script>";
                },
            },
            {
                label: "variant-image-digest",
                mutate: (value) => {
                    const variants = value.variants as Array<Record<string, unknown>>;
                    variants[0]!.imageSha256 = "0".repeat(64);
                },
            },
            {
                label: "variant-field",
                mutate: (value) => {
                    const variants = value.variants as Array<Record<string, unknown>>;
                    variants[0]!.unexpected = true;
                },
            },
            {
                label: "revision-drift",
                mutate: (value) => {
                    value.revision = 99;
                },
            },
        ];
        for (const mutation of mutations) {
            const value = JSON.parse(originalMetadata) as Record<string, unknown>;
            mutation.mutate(value);
            const before = `${JSON.stringify(value, null, 2)}\n`;
            writeFileSync(metadataPath, before);
            const result = run(fx, ["board", "render"], {
                DESIGN_RUN_DIR: runDir,
                DESIGN_TITLE: "Closed board",
            });
            if (result.exitCode === 0) {
                accepted.push(mutation.label);
            }
            if (readFileSync(metadataPath, "utf8") !== before) {
                rewritten.push(mutation.label);
            }
        }

        const reorderedTopLevel = Object.fromEntries(
            Object.entries(JSON.parse(originalMetadata) as Record<string, unknown>).reverse(),
        );
        const reorderedVariant = JSON.parse(originalMetadata) as Record<string, unknown>;
        reorderedVariant.variants = (reorderedVariant.variants as Array<Record<string, unknown>>)
            .map((variant) => Object.fromEntries(Object.entries(variant).reverse()));
        const canonicalMutations = [
            {label: "missing-final-newline", value: originalMetadata.slice(0, -1)},
            {label: "extra-final-newline", value: `${originalMetadata}\n`},
            {label: "crlf", value: originalMetadata.replaceAll("\n", "\r\n")},
            {label: "top-level-order", value: `${JSON.stringify(reorderedTopLevel, null, 2)}\n`},
            {label: "variant-order", value: `${JSON.stringify(reorderedVariant, null, 2)}\n`},
        ];
        for (const mutation of canonicalMutations) {
            expect(mutation.value).not.toBe(originalMetadata);
            writeFileSync(metadataPath, mutation.value);
            const result = run(fx, ["board", "render"], {
                DESIGN_RUN_DIR: runDir,
                DESIGN_TITLE: "Closed board",
            });
            if (result.exitCode === 0) {
                accepted.push(mutation.label);
            }
            if (readFileSync(metadataPath, "utf8") !== mutation.value) {
                rewritten.push(mutation.label);
            }
        }
        expect(accepted).toEqual([]);
        expect(rewritten).toEqual([]);
        expect(existsSync(outside)).toBe(false);

        const unsafe = fixture();
        const unsafeCreated = json(unsafe, ["run", "create"], {
            DESIGN_SCREEN: "Unsafe",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "shotgun",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Unsafe token",
            DESIGN_RUN_ID: "unsafe-token-board",
        });
        const unsafeRunDir = unsafeCreated.runDir as string;
        const unsafeImage = join(unsafe.root, "unsafe.png");
        writeFileSync(unsafeImage, TINY_PNG);
        json(unsafe, ["image", "import"], {
            DESIGN_RUN_DIR: unsafeRunDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: unsafeImage,
            DESIGN_INSPECTION_STATUS: "pass",
        });
        const unsafeResult = run(unsafe, ["board", "render"], {
            DESIGN_RUN_DIR: unsafeRunDir,
            DESIGN_TITLE: "Unsafe token board",
            DESIGN_CAPABILITY_TOKEN: "</script><script>alert(1)</script>",
        });
        expect(unsafeResult.exitCode).toBe(1);
        expect(existsSync(join(unsafeRunDir, "design-board.html"))).toBe(false);
        expect(existsSync(join(unsafeRunDir, "design-board.json"))).toBe(false);
    });

    test("checks and writes DESIGN.md through an exact approved run", () => {
        const fx = fixture();
        const target = join(fx.root, "DESIGN.md");
        expect(json(fx, ["system", "check"])).toEqual({
            status: "missing",
            target,
        });

        const created = json(fx, ["run", "create"], {
            DESIGN_SCREEN: "Design system",
            DESIGN_BRANCH: "main",
            DESIGN_KIND: "consultation",
            DESIGN_INPUT_TYPE: "description",
            DESIGN_INPUT_VALUE: "Define the project system",
            DESIGN_RUN_ID: "consultation-system",
        });
        const runDir = created.runDir as string;
        const image = join(fx.root, "approved.png");
        writeFileSync(image, TINY_PNG);
        json(fx, ["image", "import"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_LABEL: "A",
            DESIGN_IMAGE_PATH: image,
            DESIGN_INSPECTION_STATUS: "pass",
        });
        json(fx, ["board", "render"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_TITLE: "Design system direction",
        });
        json(fx, ["run", "approve"], {
            DESIGN_RUN_DIR: runDir,
            DESIGN_APPROVED_LABEL: "A",
            DESIGN_DIRECTION: "Use A",
            DESIGN_TASTE_EVIDENCE: JSON.stringify({
                fonts: {approved: ["Inter"], rejected: []},
                colors: {approved: ["slate"], rejected: []},
                layouts: {approved: ["structured grid"], rejected: []},
                aesthetics: {approved: ["quiet utility"], rejected: []},
            }),
        });

        const staged = join(fx.root, "staged-design.json");
        writeFileSync(staged, `${JSON.stringify(designInput("CLI Project"), null, 2)}\n`);
        expect(json(fx, ["system", "render"], {
            DESIGN_SYSTEM_STAGED: staged,
        })).toMatchObject({
            status: "preview",
            target,
            base_digest: null,
            project: "CLI Project",
            content: design("CLI Project"),
        });
        expect(existsSync(target)).toBe(false);
        expect(json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: runDir,
        })).toMatchObject({changed: true, approvalRunId: "consultation-system"});
        expect(readFileSync(target, "utf8")).toBe(design("CLI Project"));
        expect(json(fx, ["system", "check"])).toEqual({
            status: "canonical",
            target,
            digest: createHash("sha256").update(design("CLI Project")).digest("hex"),
            project: "CLI Project",
            content: design("CLI Project"),
            sections: {
                product_context: "- **What this is:** Local dashboard",
                aesthetic_direction: "- **Direction:** Industrial/Utilitarian",
                typography: "- **Display/Hero:** Satoshi",
                color: "- **Primary:** #0F766E",
                spacing: "- **Base unit:** 4px",
                layout: "- **Grid:** 12 columns",
                motion: "- **Approach:** Minimal-functional",
                decisions_log: [
                    "| Date | Decision | Rationale |",
                    "|------|----------|-----------|",
                    "| 2026-08-24 | Initial system | Approved consultation |",
                ].join("\n"),
            },
        });

        const bypassTarget = join(fx.root, "bypass", "DESIGN.md");
        const bypass = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_TARGET: bypassTarget,
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_APPROVAL_RUN_DIR: runDir,
        });
        expect(bypass.exitCode).toBe(1);
        expect(bypass.stderr).toContain("DESIGN_SYSTEM_TARGET is not supported");
        expect(existsSync(bypassTarget)).toBe(false);

        const before = readFileSync(target, "utf8");
        const validInput = `${JSON.stringify(designInput("CLI Project"), null, 2)}\n`;
        const malformedInputs: Array<string | Buffer> = [
            validInput.slice(0, -1),
            `${validInput}\n`,
            validInput.replaceAll("\n", "\r\n"),
            `${validInput.slice(0, -1)}\0\n`,
            Buffer.from([0xff, 0x0a]),
            "{invalid}\n",
            `${JSON.stringify({...designInput("CLI Project"), extra: true})}\n`,
        ];
        const accepted: number[] = [];
        for (const [index, content] of malformedInputs.entries()) {
            const path = join(fx.root, `invalid-design-${index}.json`);
            writeFileSync(path, content);
            const result = run(fx, ["system", "write"], {
                DESIGN_SYSTEM_STAGED: path,
                DESIGN_APPROVAL_RUN_DIR: runDir,
            });
            if (result.exitCode === 0) {
                accepted.push(index);
            }
            expect(result.stdout).toBe("");
            expect(readFileSync(target, "utf8")).toBe(before);
        }
        const linked = join(fx.root, "linked-design.json");
        symlinkSync(staged, linked);
        const linkedResult = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: linked,
            DESIGN_APPROVAL_RUN_DIR: runDir,
        });
        expect(linkedResult.exitCode).toBe(1);
        expect(linkedResult.stdout).toBe("");
        expect(linkedResult.stderr).toMatch(/regular file/i);
        expect(accepted).toEqual([]);

        writeFileSync(target, "corrupt\n");
        const invalidCheck = run(fx, ["system", "check"]);
        expect(invalidCheck.exitCode).toBe(1);
        expect(invalidCheck.stdout).toBe("");
        expect(invalidCheck.stderr).toMatch(/invalid DESIGN\.md/i);
        expect(readFileSync(target, "utf8")).toBe("corrupt\n");
    });

    test("publishes a text-only approved Design system through the typed writer", () => {
        const fx = fixture();
        const staged = join(fx.root, "text-approved-design.json");
        writeFileSync(staged, `${JSON.stringify(designInput("Text Project"), null, 2)}\n`);

        const written = json(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_SYSTEM_TEXT_APPROVED: "true",
        });
        expect(written).toMatchObject({
            changed: true,
            approvalMode: "text",
            approvalRunId: null,
        });
        expect(readFileSync(join(fx.root, "DESIGN.md"), "utf8")).toBe(
            design("Text Project"),
        );

        const missing = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
        });
        expect(missing.exitCode).toBe(1);
        expect(missing.stdout).toBe("");
        expect(missing.stderr).toMatch(/exactly one run or text approval mode/i);
        const malformed = run(fx, ["system", "write"], {
            DESIGN_SYSTEM_STAGED: staged,
            DESIGN_SYSTEM_TEXT_APPROVED: "yes",
        });
        expect(malformed.exitCode).toBe(1);
        expect(malformed.stdout).toBe("");
        expect(malformed.stderr).toContain("DESIGN_SYSTEM_TEXT_APPROVED must be true");
    });
});
