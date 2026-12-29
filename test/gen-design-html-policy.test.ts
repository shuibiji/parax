/**
 * @fileoverview 验证 HTML 生成规则的来源、预览和批准边界，并真跑生成的保存命令
 */
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {spawnSync} from "node:child_process";
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, sep} from "node:path";
import {validateBrowserPath} from "../lib/browser/browser-commands.ts";
import {browserPaths} from "../lib/browser/browser-state.ts";
import {genDesignHtmlPolicy} from "../scripts/resolvers/gen-design-html-policy.ts";
import {genBrowserCapabilityProbe} from "../scripts/resolvers/gen-browser-capability-probe.ts";
import {canRevokeReads} from "./helpers/fs-caps.ts";

test.each([undefined, "unknown"])("rejects HTML prototype stage %s", (stage) => {
    expect(() => genDesignHtmlPolicy("claude", stage)).toThrow(/unknown HTML prototype stage/);
});

const ROOT = join(import.meta.dir, "..");
const roots: string[] = [];
// 按执行顺序拼接四个阶段的指引
const policyText = ["source", "build", "preview", "save"].map((stage) => genDesignHtmlPolicy("claude", stage)).join("\n");

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

/**
 * 创建带一次提交的仓库、隔离状态目录、成品目录、成品源码和一份有效的保存输入
 */
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "gen-design-html-"));
    roots.push(root);
    const runtime = join(root, "runtime with spaces");
    symlinkSync(ROOT, runtime, process.platform === "win32" ? "junction" : "dir");
    const repo = join(root, "repo");
    const state = join(root, "state");
    const env: Record<string, string> = {...process.env as Record<string, string>, HOME: join(root, "home"), PARAX_STATE_ROOT: state,
        TMPDIR: join(root, "tmp"), PARAX_ROOT: runtime, LC_ALL: "C",
        GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
        GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test"};
    for (const path of [repo, env.HOME!, env.TMPDIR!, join(state, "tmp")]) {
        mkdirSync(path, {recursive: true});
    }
    writeFileSync(join(repo, "README.md"), "Landing fixture\n");
    const git = spawnSync("bash", ["-c", "git init -q -b main && git add README.md && git commit -qm seed"], {cwd: repo, env, encoding: "utf8"});
    expect(git.status, git.stderr).toBe(0);
    delete env.PARAX_PROJECT_SLUG;
    const slugResult = spawnSync("bun", [join(ROOT, "bin/parax-slug.ts")], {cwd: repo, env, encoding: "utf8"});
    expect(slugResult.status, slugResult.stderr).toBe(0);
    const slug = slugResult.stdout.trim();
    env.SLUG = slug;
    env.PARAX_PROJECT_SLUG = slug;
    env.DESIGN_DIR = join(state, "projects", slug, "designs", "landing-20261027");
    mkdirSync(env.DESIGN_DIR, {recursive: true});
    const staged = join(state, "tmp", "finalized.html");
    writeFileSync(staged, "<!doctype html>\n<title>Landing</title>\n");
    const input = join(state, "tmp", "input.json");
    writeFileSync(input, JSON.stringify({
        source_mockup: null, source_plan: null, mode: "freeform", pretext_tier: "Simple layout",
        framework: "vanilla", iterations: 0, screen: "landing",
    }));
    return {repo, state, env, staged, input};
}

/**
 * 在隔离仓库用 bash 执行命令
 * @param fx 隔离的测试环境
 * @param command 已提取的命令
 */
function run(fx: ReturnType<typeof fixture>, command: string) {
    return spawnSync("bash", ["-u", "-o", "pipefail", "-c", command], {cwd: fx.repo, env: fx.env, encoding: "utf8", timeout: 30_000});
}

/**
 * 取出包含指定命令的 Bash 代码块
 * @param marker 所需命令的特征文字
 */
function commandBlock(marker: string): string {
    const blocks = [...policyText.matchAll(/```bash\n([\s\S]*?)```/g)];
    const matches = blocks.map((match) => match[1]!).filter((block) => block.includes(marker));
    expect(matches).toHaveLength(1);
    return matches[0]!;
}

describe("gen-design-html-policy", () => {
    test("keeps explicit sources and all three discovery branches", () => {
        const text = policyText.replace(/\s+/g, " ");
        expect(text).toContain("Do not replace it with a discovered file");
        expect(text).toMatch(/Case A.*selected approval list (row|record).*five fields/);
        for (const name of ["design-consultation", "design-shotgun", "plan-design-review"]) {
            expect(text).toContain(`/parax-${name}`);
        }
        expect(text).toContain("Read full page content only after selection");
        expect(text).toContain("from the owning project package");
        expect(text).toContain('bun "${PARAX_ROOT}/bin/parax-design.ts" approval read "<exact-design-dir>"');
        expect(text).toContain("latest formal Plan in the project");
        expect(text).toContain("approved_variant");
        expect(text).toContain("metadata.html_file");
        expect(text).not.toContain("`finalized.*`");
        expect(text).toMatch(/prior finalized page[^.]*hasn't said whether to evolve it or start fresh[^.]*ask/i);
        expect(text).toMatch(/Start fresh (uses|keeps) the (selected |approved )*image/);
        expect(text).not.toContain("Start fresh selects sources again");
        expect(text).toMatch(/Case B\W+Plan (?:and\W+)?or unapproved variants\W+no approval\W+use the selected Plan\b/i);
        expect(text).toMatch(/show the (?:candidate )?PNG inline before asking the user to choose a source/i);
        expect(text).toContain("Offer direct Plan-to-HTML only when a formal Plan is available.");
        expect(text).toMatch(/Case C\W+neither approval\W+Plan\W+nor variants\W+offer preceding design work\b/i);
        expect(text).toContain("The variant listing is discovery, never image approval.");
        expect(text).toMatch(/sources you plan to combine conflict[^.]*hasn't said which to use[^.]*exact paths[^.]*purpose[^.]*ask/i);
        expect(text).toMatch(/published page[^.]*named directly[^.]*`bun "\$\{PARAX_ROOT\}\/bin\/parax-design\.ts" finalized read "<exact-design-dir>"`/i);
        expect(text).toMatch(/other prototype[^.]*read (?:its|the) source file in full/i);
        expect(text).toContain("preserves user edits");
    });

    test("a broken finalized list preserves the approval result and variant paths", () => {
        const fx = fixture();
        const approval = commandBlock("approval list");
        const finalized = commandBlock("finalized list");
        const variants = commandBlock("variant-*.png");
        const png = join(fx.env.DESIGN_DIR!, "variant-A.png");
        writeFileSync(png, "");
        const written = run(fx, `bun "$PARAX_ROOT/bin/parax-design.ts" finalized write "$DESIGN_DIR" "${fx.input}" "${fx.staged}"`);
        expect(written.status, written.stderr).toBe(0);
        projectRows(join(fx.state, "projects", fx.env.SLUG!), "UPDATE parax_designs SET meta_json = '{'");
        const broken = run(fx, finalized);
        expect(broken.status).toBe(1);
        expect(broken.stderr).toContain("parax-design:");
        const found = run(fx, approval);
        expect(found.status, found.stderr).toBe(0);
        expect(JSON.parse(found.stdout)).toEqual({approvals: []});
        delete fx.env.SLUG;
        const images = run(fx, variants);
        expect(images.status, images.stderr).toBe(0);
        expect(images.stdout.trim()).toBe(png);
        fx.env.SLUG = "no-designs-yet";
        fx.env.PARAX_PROJECT_SLUG = fx.env.SLUG;
        const missingApprovals = run(fx, approval);
        expect(missingApprovals.status, missingApprovals.stderr).toBe(0);
        expect(JSON.parse(missingApprovals.stdout)).toEqual({approvals: []});
        const missingFinalized = run(fx, finalized);
        expect(missingFinalized.status, missingFinalized.stderr).toBe(0);
        expect(JSON.parse(missingFinalized.stdout)).toEqual({finalized: []});
        const missing = run(fx, variants);
        expect(missing.status).not.toBe(0);
        expect(missing.stdout).toBe("");
        expect(missing.stderr).toContain(join(fx.state, "projects", fx.env.SLUG, "designs"));
        expect(missing.stderr).toContain("No such file or directory");
        expect(policyText.replace(/\s+/g, " ")).toMatch(/no candidate output.*exact query root.*missing.*silently skip/i);
        const project = join(fx.state, "projects", fx.env.SLUG);
        mkdirSync(project, {recursive: true});
        writeFileSync(join(project, "designs"), "not a directory\n");
        const approvals = run(fx, approval);
        expect(approvals.status, approvals.stderr).toBe(0);
        expect(JSON.parse(approvals.stdout)).toEqual({approvals: []});
        const pages = run(fx, finalized);
        expect(pages.status, pages.stderr).toBe(0);
        expect(JSON.parse(pages.stdout)).toEqual({finalized: []});
        const invalid = run(fx, variants);
        expect(invalid.status).not.toBe(0);
        expect(invalid.stderr).toContain("Not a directory");
    });
    test.skipIf(!canRevokeReads())("an inaccessible variant directory reports the native error", () => {
        const fx = fixture();
        chmodSync(fx.state, 0o000);
        try {
            const result = run(fx, commandBlock("variant-*.png"));
            expect(result.status).not.toBe(0);
            expect(result.stdout).toBe("");
            expect(result.stderr).toContain("Permission denied");
        } finally {
            chmodSync(fx.state, 0o700);
        }
    });

    test("previews and refines staged files before publishing the chosen format", () => {
        const text = policyText.replace(/\s+/g, " ");
        expect(text).toContain("a separate staged file with the chosen extension");
        expect(text).toMatch(/Iterate more.*only the writer publishes/i);
    });

    test("requires the local Pretext bundle and real four-width preview", () => {
        const output = policyText;
        const probe = genBrowserCapabilityProbe("design-html", "claude");
        const probeStart = output.indexOf(probe);
        expect(probeStart).toBeGreaterThanOrEqual(0);
        expect(output.indexOf('`bun "${PARAX_ROOT}/bin/parax-browser.ts" load-html "<staged-finalized.html>"`')).toBeGreaterThanOrEqual(probeStart + probe.length);
        expect(output).toContain("committed `assets/pretext/pretext.js`");
        expect(output).toContain("https://esm.sh/@chenglou/pretext");
        expect(output).toContain("materializeLineRange");
        expect(output).toContain("<!-- FALLBACK:");
        expect(output).toContain("`targetPath`");
        expect(output).toMatch(/bundle (?:is )?missing or unreadable/);
        const fx = fixture();
        // 打印传给浏览器的参数，实际创建截图目录
        const command = `bun() { printf '%s\\n' "$@"; }\n${commandBlock(" responsive ")}`;
        const directories = [run(fx, command), run(fx, command)].map((capture) => {
            expect(capture.status, capture.stderr).toBe(0);
            const [script, action, directory, ...widths] = capture.stdout.trimEnd().split("\n");
            expect(script).toBe(join(fx.env.PARAX_ROOT!, "bin/parax-browser.ts"));
            expect(action).toBe("responsive");
            const browserDir = realpathSync(browserPaths(fx.state, fx.env.SLUG!).browserDir);
            const previewDir = realpathSync(directory!);
            expect(previewDir.startsWith(`${browserDir}${sep}`)).toBe(true);
            expect(validateBrowserPath(directory!, [fx.repo, browserDir,
                join(fx.state, "projects", fx.env.SLUG!, "designs"),
                join(fx.state, "projects", fx.env.SLUG!, "qa-runs")])).toBe(previewDir);
            expect(statSync(directory!).isDirectory()).toBe(true);
            expect(widths).toEqual(["--widths", "375,768,1024,1440"]);
            return previewDir;
        });
        expect(directories[0]).not.toBe(directories[1]);
        expect(output).toContain("component source is not a webpage");
    });

    test("presents the actual preview after available checks and before feedback", () => {
        const text = policyText.replace(/\s+/g, " ");
        const load = text.indexOf('`bun "${PARAX_ROOT}/bin/parax-browser.ts" load-html "<staged-finalized.html>"`');
        const fixes = text.indexOf("repeat affected checks");
        const present = text.indexOf("Open the actual preview for the user");
        const feedback = text.indexOf("Follow the preview section for inline evidence");
        expect(load).toBeGreaterThanOrEqual(0);
        expect(fixes).toBeGreaterThan(load);
        expect(present).toBeGreaterThan(fixes);
        expect(feedback).toBeGreaterThan(present);
        const addresses = text.slice(present, feedback);
        expect(addresses).toContain("local HTTP server or the staged file for vanilla");
        expect(addresses).toContain("rendered preview URL for framework code");
        expect(text).toContain("automatic viewport verification was not run");
    });
    test("chooses the Pretext tier before deciding standalone HTML or a framework component", () => {
        const output = policyText.replace(/\s+/g, " ");
        const tier = output.indexOf("Simple layout");
        const framework = output.indexOf("React, Svelte, or Vue");
        expect(tier).toBeGreaterThanOrEqual(0);
        expect(framework).toBeGreaterThan(tier);
        const routing = output.slice(tier, framework);
        expect(routing).toMatch(/Simple layout[^;.]*Card\/grid[^;.]*`prepare`[^;.]*`layout`/i);
        expect(routing).toMatch(/Chat\/messaging[^;.]*`prepareWithSegments`[^;.]*`walkLineRanges`/i);
        expect(routing).toMatch(/Content-heavy[^;.]*`prepareWithSegments`[^;.]*`layoutNextLine`/i);
        expect(routing).toMatch(/Complex editorial[^;.]*`layoutWithLines`/i);
        expect(output).toMatch(/For Evolve[^.]*source's format and language[^.]*unless the user requests a change/i);
        expect(output).toContain("Without one, generate standalone HTML without asking.");
        expect(output).toMatch(/no format was specified[^.]*standalone HTML \(recommended\) or a component/i);
        expect(output).toMatch(/TypeScript or JavaScript only if the language is still undecided/i);
        expect(output).toContain("@chenglou/pretext@0.0.8");
        expect(output).toMatch(/package.*lockfile.*approval.*@chenglou\/pretext@0\.0\.8/);
        const start = output.indexOf("`layoutWithLines(prepared");
        const end = output.indexOf("`walkLineRanges(prepared");
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const lines = output.slice(start, end);
        expect(lines).toContain("result.lines.length * lineHeight");
    });

    test("offers a missing-root export without blocking the approved page", () => {
        const output = policyText;
        const text = output.replace(/\s+/g, " ");
        expect(text).toMatch(/Offer root design-system export.*Create \/ Skip.*only if.*`missing`/);
        expect(text).toMatch(/later saves.*`canonical` readback.*successful export/);
        expect(text).toContain("Honor an earlier Skip unless the user changes that choice.");
        expect(text).toMatch(/export fails.*save the approved page/i);
        expect(text).not.toContain("stop on malformed output");
        for (const row of [
            "| approved-mockup | actual selected PNG | actual consumed formal Plan or null |",
            "| plan-driven | null | actual consumed formal Plan |",
            "| freeform | null | null |",
            "| evolve | actual retained PNG or null | actual retained formal Plan or null |",
        ]) {
            expect(output).toContain(row);
        }
        expect(text).toContain("The writer derives `html_file`, `date`, and current `branch`, and saves exactly those ten fields in the project database. The page stays on disk.");
    });

    test("shows the adopted PNG before feedback, including after edits and Iterate", () => {
        const text = readFileSync(join(ROOT, "skills/design-html/sections/preview-and-finalize.md"), "utf8").replace(/\s+/g, " ");
        expect(text).toContain("Each round, show the actual preview and any adopted PNG");
        expect(text).toContain("repeat affected checks before showing the next preview");
    });

    test("records actual sources and keeps copy separately authorized", () => {
        const output = policyText;
        for (const field of ["source_mockup", "source_plan", "mode", "pretext_tier", "framework", "iterations", "screen"]) {
            expect(output).toContain("`" + field + "`");
        }
        expect(output).toMatch(/haven't chosen one for this save, offer Copy to project \/ Iterate more \/ Done/i);
        expect(output.replace(/\s+/g, " ")).toMatch(/Copy.*existing target.*(new|create).*approval/i);
        expect(output).toContain("user-supplied PNG");
        expect(output.replace(/\s+/g, " ")).toMatch(/exact absolute PNG path for `source_mockup`.*current-project `parax-plan:\/\/<slug>\/<plan_key>` reference for `source_plan`/i);
        expect(output).toContain("Never write TODOS.md");
        expect(output.replace(/\s+/g, " ")).toContain("Done leaves project source unchanged.");
        expect(output).toContain("Recommend `/parax-design-review` without invoking it.");
    });

    test("prepare and save use the same screen identifier without changing the display name", () => {
        const fx = fixture();
        const prepare = commandBlock("finalized prepare");
        const id = "queue-details";
        const prepared = run(fx, prepare.replace("<screen-id>", id));
        expect(prepared.status, prepared.stderr).toBe(0);
        fx.env.DESIGN_DIR = JSON.parse(prepared.stdout).designDir;
        const input = {...JSON.parse(readFileSync(fx.input, "utf8")), screen: id};
        writeFileSync(fx.input, JSON.stringify(input));
        const saved = run(fx, commandBlock("finalized write").replace("<input.json>", fx.input).replace("<validated-staged-output>", fx.staged));
        expect(saved.status, saved.stderr).toBe(0);
        expect(JSON.parse(saved.stdout).metadata.screen).toBe(id);
        const policy = policyText;
        expect(policy).toContain("Preserve the original screen name and path spelling for display.");
        expect(policy.replace(/\s+/g, " ")).toContain("For storage, use one lowercase screen identifier with words of letters or digits separated by hyphens");
        expect(policy).toMatch(/ask for a screen name only if neither the user nor the selected source/i);
    });

    test("a failed optional export for a missing root leaves finalized publication available", () => {
        const fx = fixture();
        const check = run(fx, 'bun "${PARAX_ROOT}/bin/parax-design.ts" system check');
        expect(check.status, check.stderr).toBe(0);
        expect(JSON.parse(check.stdout).status).toBe("missing");
        const render = run(fx, 'DESIGN_SYSTEM_STAGED="${TMPDIR}/absent.json" bun "${PARAX_ROOT}/bin/parax-design.ts" system render');
        expect(render.status).toBe(1);
        expect(render.stderr).toContain("absent.json");
        const saved = run(fx, commandBlock("finalized write").replace("<input.json>", fx.input).replace("<validated-staged-output>", fx.staged));
        expect(saved.status, saved.stderr).toBe(0);
        expect(JSON.parse(saved.stdout).content).toBe(readFileSync(fx.staged, "utf8"));
    });

    test("a root read error leaves the page independently publishable in one writer result", () => {
        const fx = fixture();
        const rootFile = join(fx.repo, "DESIGN.md");
        writeFileSync(rootFile, "broken system\n");
        const root = run(fx, 'bun "${PARAX_ROOT}/bin/parax-design.ts" system check');
        expect(root.status).toBe(1);
        expect(root.stderr).toContain("parax-design:");
        const save = commandBlock("finalized write").replace("<validated-staged-output>", fx.staged);
        const saved = run(fx, save.replace("<input.json>", fx.input));
        expect(saved.status, saved.stderr).toBe(0);
        expect(saved.stdout.trim().split("\n")).toHaveLength(1);
        const result = JSON.parse(saved.stdout);
        const htmlFile = join(fx.env.DESIGN_DIR!, "finalized.html");
        expect(result).toEqual({designDir: fx.env.DESIGN_DIR, content: readFileSync(fx.staged, "utf8"), metadata: {
            ...JSON.parse(readFileSync(fx.input, "utf8")), html_file: htmlFile, date: expect.any(String), branch: "main",
        }});
        expect(readFileSync(rootFile, "utf8")).toBe("broken system\n");
        const edited = "<!doctype html>\n<title>User edit</title>\n";
        writeFileSync(htmlFile, edited);
        const failing = run(fx, save.replace("<input.json>", join(fx.state, "tmp", "missing-input.json")));
        expect(failing.status).toBe(1);
        expect(failing.stderr).toContain("missing-input.json");
        expect(failing.stdout).toBe("");
        const later = run(fx, 'bun "${PARAX_ROOT}/bin/parax-design.ts" finalized read "$DESIGN_DIR"');
        expect(later.status, later.stderr).toBe(0);
        expect(JSON.parse(later.stdout).content).toBe(edited);
    });
});
