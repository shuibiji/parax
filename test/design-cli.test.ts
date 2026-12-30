/**
 * @fileoverview 验证设计产物命令的解析、生命周期和品味记录
 */
import {projectRows} from "./helpers/artifact-handoff.ts";
import {afterEach, describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, dirname, join, sep} from "node:path";
import {spawnSync} from "node:child_process";

import {parseDesignArgv} from "../bin/parax-design.ts";
import {saveDesign} from "../lib/design/design-records.ts";
import {withProjectWrite} from "../lib/db";
import {stopDesignDaemon} from "../lib/design/design-daemon-client.ts";
import {DESIGN_DAEMON_MARKER, readDesignDaemonState} from "../lib/design/design-daemon-state.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-design.ts");
const TINY_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const dirs: string[] = [];

interface CommandResult {
    status: number | null;
    stdout: string;
    stderr: string;
}

interface Fixture {
    root: string;
    home: string;
    stateRoot: string;
    image: string;
    env: Record<string, string>;
}

/**
 * 创建设计命令的隔离测试环境
 * @returns 测试环境的路径和环境变量
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-design-cli-"));
    dirs.push(root);
    const home = join(root, "home");
    const stateRoot = join(home, ".parax");
    const temporary = join(root, "tmp");
    mkdirSync(home, {recursive: true});
    mkdirSync(temporary);
    const image = join(root, "generated.png");
    writeFileSync(image, TINY_PNG);
    return {
        root,
        home,
        stateRoot,
        image,
        env: {
            ...process.env,
            HOME: home,
            PARAX_STATE_ROOT: stateRoot,
            TMPDIR: temporary,
            SLUG: "owner-repo",
            PARAX_PROJECT_SLUG: "owner-repo",
        },
    };
}

/**
 * 执行设计 CLI 命令
 * @param fx 设计 CLI 测试环境
 * @param args 命令参数
 * @param env 环境变量覆盖值
 * @returns 子进程结果
 */
function run(fx: Fixture, args: string[], env: Record<string, string>): CommandResult {
    const result = spawnSync("bun", [CLI, ...args], {
        cwd: fx.root,
        encoding: "utf8",
        timeout: 20_000,
        env: {...fx.env, ...env},
    });
    return {status: result.status, stdout: String(result.stdout), stderr: String(result.stderr)};
}

/**
 * 解析成功命令的 JSON 输出
 * @param result 子进程结果
 * @returns 解析后的 JSON 对象
 */
function json(result: CommandResult): Record<string, unknown> {
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
}

/**
 * 准备指定方案的图片与看板命令
 * @param fx 设计命令的测试环境
 * @param screen 界面名称
 * @param labels 本次使用的原标签
 */
function comparison(fx: Fixture, screen = "checkout", labels = ["A", "B", "C"]) {
    const designDir = join(fx.stateRoot, "projects", "owner-repo", "designs", `${screen}-20260908`);
    mkdirSync(designDir, {recursive: true});
    const images = labels.map((label) => {
        const path = join(designDir, `variant-${label}.png`);
        writeFileSync(path, TINY_PNG);
        return path;
    });
    const output = join(designDir, "design-board.html");
    return {designDir, images, output, args: ["compare", "--images", images.join(","), "--output", output]};
}

/**
 * 用本地命令记录浏览器打开的地址
 * @param fx 设计命令的测试环境
 */
function captureOpenedUrls(fx: Fixture): string {
    const bin = join(fx.root, "bin");
    mkdirSync(bin, {recursive: true});
    const opened = join(fx.root, "opened-urls.txt");
    const systemOpener = process.platform === "darwin" ? "open" : "xdg-open";
    const opener = join(bin, process.platform === "win32" ? "opened.ts" : systemOpener);
    writeFileSync(opener, `#!/usr/bin/env bun
/**
 * @fileoverview 记录测试命令打开的地址而不启动浏览器
 */
import {appendFileSync} from "node:fs";
appendFileSync(process.env.TEST_OPENED_URLS, process.argv.at(-1) + "\\n");
`, {mode: 0o755});
    if (process.platform === "win32") {
        const build = spawnSync(process.execPath, ["build", "--compile", opener, "--outfile", join(bin, "cmd.exe")], {encoding: "utf8"});
        expect(build.status, build.stderr).toBe(0);
    }
    fx.env.PATH = `${bin}${delimiter}${process.env.PATH}`;
    fx.env.TEST_OPENED_URLS = opened;
    return opened;
}

/**
 * 核对本地生成和服务发布的两份回执
 * @param result 服务命令的执行结果
 * @param board 本次比较的图片和输出目录
 */
function publication(result: CommandResult, board: ReturnType<typeof comparison>) {
    expect(result.status, result.stderr).toBe(0);
    const outputs = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(outputs).toHaveLength(2);
    expect(outputs[0]).toEqual({outputPath: board.output, variants: board.images.length});
    expect(outputs[1]).toEqual({
        id: expect.stringMatching(/^b-\d{8}-\d{6}-[a-z0-9]+$/), url: expect.any(String), sourceDir: realpathSync(board.designDir),
    });
    expect(new URL(outputs[1].url).pathname).toBe(`/boards/${outputs[1].id}/`);
    return outputs[1];
}

/**
 * 查询批准记录关联的图片
 * @param project 项目目录
 */
function approvalImages(project: string) {
    return projectRows(project, `SELECT a.rel_path FROM parax_assets a JOIN parax_designs d ON d.id = a.owner_id
        WHERE a.owner_table = 'parax_designs' AND d.kind = 'approval'`);
}

afterEach(async () => {
    for (const dir of dirs.splice(0)) {
        const stateFile = join(dir, "home", ".parax", "projects", "owner-repo", "design.json");
        const state = readDesignDaemonState(stateFile);
        if (state) {
            await stopDesignDaemon({daemon: {pid: state.pid, port: state.port, version: state.version, stateFile, spawned: false}, force: true});
        }
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("design artifact CLI", () => {
    test("compare writes the fixed self-contained board and one output object", () => {
        const fx = fixture();
        const board = comparison(fx);
        const result = run(fx, board.args, {});
        expect(json(result)).toEqual({outputPath: board.output, variants: 3});
        expect(readFileSync(board.output, "utf8").match(/data:image\/png;base64,/g)).toHaveLength(3);
        expect(existsSync(join(fx.stateRoot, "projects", "owner-repo", "design.json"))).toBe(false);
        expect(result.stderr).not.toContain("BOARD_PUBLISHED");
    });

    test("compare preserves commas in the state root for one or more images", () => {
        const fx = fixture();
        fx.stateRoot = join(fx.home, "state,local");
        fx.env.PARAX_STATE_ROOT = fx.stateRoot;
        for (const labels of [["A"], ["C", "A"]]) {
            const board = comparison(fx, "checkout", labels);
            expect(json(run(fx, board.args, {}))).toEqual({outputPath: board.output, variants: labels.length});
        }
    });

    test.each([["H"], ["C", "A"], ["C", "A", "B"], "ABCDEFGH".split("")].map((labels) => [labels]))("compare preserves the supplied original labels %j", (labels) => {
        const fx = fixture();
        const board = comparison(fx, "checkout", labels);
        writeFileSync(join(board.designDir, "variant-D.png"), TINY_PNG);
        expect(json(run(fx, board.args, {}))).toEqual({outputPath: board.output, variants: labels.length});
        const html = readFileSync(board.output, "utf8");
        expect([...html.matchAll(/<article class="variant" data-variant="([A-H])"/g)].map((match) => match[1])).toEqual(labels);
    });

    test("compare rejects invalid image lists without overwriting the existing HTML", () => {
        const fx = fixture();
        const board = comparison(fx);
        json(run(fx, board.args, {}));
        const original = readFileSync(board.output, "utf8");
        const current = join(board.designDir, "current.png");
        const invalid = join(board.designDir, "variant-I.png");
        writeFileSync(current, TINY_PNG);
        writeFileSync(invalid, TINY_PNG);
        const indirect = [board.designDir, "..", basename(board.designDir), "variant-B.png"].join(sep);
        for (const [images, diagnostic] of [
            [[board.images[0]!, board.images[0]!, board.images[2]!], "design board image labels must be distinct"],
            [Array(9).fill(board.images[0]), "design board requires one to eight images"],
            [[fx.image], "compare requires exact image paths"],
            [[current], "design board image must be named variant-<A-H>.png"],
            [[invalid], "design board image must be named variant-<A-H>.png"],
            [[join(board.designDir, "variant-H.png")], "ENOENT"],
            [[board.images[0]!, indirect], "compare requires exact image paths"],
        ] as const) {
            const failed = run(fx, ["compare", "--images", images.join(","), "--output", board.output], {});
            expect(failed.status).toBe(1);
            expect(failed.stderr).toContain(diagnostic);
            expect(failed.stdout).toBe("");
            expect(readFileSync(board.output, "utf8")).toBe(original);
        }
    });

    test("approval preserves H through its writer, strict reader and exact PNG", () => {
        const fx = fixture();
        const board = comparison(fx, "checkout", ["H"]);
        const initialized = spawnSync("git", ["init", "-b", "main"], {cwd: fx.root, env: fx.env, encoding: "utf8"});
        expect(initialized.status, initialized.stderr).toBe(0);
        const input = join(fx.stateRoot, "tmp", "design-approval.json");
        mkdirSync(dirname(input), {recursive: true});
        const confirmed = {approved_variant: "H", feedback: "Keep H and its compact controls.", screen: "Checkout"};
        writeFileSync(input, JSON.stringify(confirmed));
        const written = json(run(fx, ["approval", "write", board.designDir, input], {}));
        expect(written).toEqual({...confirmed, date: expect.any(String), branch: "main"});
        expect(json(run(fx, ["approval", "read", board.designDir], {}))).toEqual(written);
        expect(approvalImages(join(fx.stateRoot, "projects/owner-repo"))).toEqual([{rel_path: "designs/checkout-20260908/variant-H.png"}]);
        expect(readFileSync(board.images[0]!)).toEqual(TINY_PNG);
    });

    test("compare serve publishes new image bytes with two outputs and opens only its returned URL", async () => {
        const fx = fixture();
        const board = comparison(fx);
        const opened = captureOpenedUrls(fx);
        const first = run(fx, [...board.args, "--serve"], {});
        const initial = publication(first, board);
        expect(first.stderr).toContain("DAEMON_STARTED");
        for (const marker of ["BOARD_PUBLISHED", "BOARD_URL", "SERVE_STARTED"]) {
            expect(first.stderr).toContain(marker);
        }
        const before = await (await fetch(initial.url)).text();
        expect(before).toContain(TINY_PNG.toString("base64"));
        // 追加尾随字节仍是有效 PNG，且能证明托管页面确实读取了新文件
        const updated = Buffer.concat([TINY_PNG, Buffer.from("next comparison")]);
        writeFileSync(board.images[0]!, updated);
        const next = run(fx, [...board.args, "--serve"], {});
        const updatedBoard = publication(next, board);
        expect(updatedBoard.id).not.toBe(initial.id);
        expect(next.stderr).toContain("DAEMON_ATTACHED");
        expect((await fetch(initial.url)).status).toBe(404);
        expect(await (await fetch(updatedBoard.url)).text()).toContain(updated.toString("base64"));
        const deadline = Date.now() + 2_000;
        while ((!existsSync(opened) || readFileSync(opened, "utf8").trim().split("\n").length < 2) && Date.now() < deadline) {
            await Bun.sleep(20);
        }
        expect(readFileSync(opened, "utf8").trim().split("\n")).toEqual([initial.url, updatedBoard.url]);
    }, 20_000);

    test("compare serve reports a refused publication without success markers or opening a URL", async () => {
        const fx = fixture();
        const firstBoard = comparison(fx);
        const openedFile = captureOpenedUrls(fx);
        const first = run(fx, [...firstBoard.args, "--serve"], {PARAX_DESIGN_DAEMON_MAX_BOARDS: "1"});
        const published = publication(first, firstBoard);
        const deadline = Date.now() + 2_000;
        while (!existsSync(openedFile) && Date.now() < deadline) {
            await Bun.sleep(20);
        }
        const opened = readFileSync(openedFile, "utf8");
        const secondBoard = comparison(fx, "settings");
        const failed = run(fx, [...secondBoard.args, "--serve"], {});
        expect(failed.status).toBe(1);
        expect(failed.stderr).toContain("HTTP 503");
        expect(failed.stdout.trim().split("\n")).toHaveLength(1);
        expect(JSON.parse(failed.stdout)).toEqual({outputPath: secondBoard.output, variants: 3});
        for (const marker of ["BOARD_PUBLISHED", "BOARD_URL", "SERVE_STARTED"]) {
            expect(failed.stderr).not.toContain(marker);
        }
        expect(readFileSync(openedFile, "utf8")).toBe(opened);
        expect((await fetch(published.url)).status).toBe(200);
    }, 20_000);

    test("approval writes and strictly reads the fixed record without requiring Board feedback", () => {
        const fx = fixture();
        const board = comparison(fx);
        const initialized = spawnSync("git", ["init", "-b", "design-review"], {cwd: fx.root, env: fx.env, encoding: "utf8"});
        expect(initialized.status, initialized.stderr).toBe(0);
        const input = join(fx.stateRoot, "tmp", "design-approval.json");
        mkdirSync(dirname(input), {recursive: true});
        const confirmed = {approved_variant: "B", feedback: "Keep the hierarchy and larger submit control.", screen: "Checkout"};
        writeFileSync(input, JSON.stringify(confirmed));
        const started = Date.now();
        const written = json(run(fx, ["approval", "write", board.designDir, input], {}));
        expect(written).toEqual({...confirmed, date: expect.any(String), branch: "design-review"});
        expect(Date.parse(String(written.date))).toBeGreaterThanOrEqual(started);
        expect(Date.parse(String(written.date))).toBeLessThanOrEqual(Date.now());
        expect(json(run(fx, ["approval", "read", board.designDir], {}))).toEqual(written);
        const project = join(fx.stateRoot, "projects/owner-repo");
        expect(projectRows(project, "SELECT kind, meta_json FROM parax_designs")).toEqual([{kind: "approval", meta_json: JSON.stringify(written)}]);
        writeFileSync(input, JSON.stringify({...confirmed, approved_variant: "C", feedback: "Use the quieter confirmed layout."}));
        const changed = json(run(fx, ["approval", "write", board.designDir, input], {}));
        expect(changed).toMatchObject({approved_variant: "C", feedback: "Use the quieter confirmed layout."});
        expect(json(run(fx, ["approval", "read", board.designDir], {}))).toEqual(changed);
        expect(approvalImages(project)).toEqual([{rel_path: "designs/checkout-20260908/variant-C.png"}]);
        expect(readFileSync(board.images[2]!)).toEqual(TINY_PNG);
    });

    test("approval rejects malformed input, unmanaged files, missing images and corrupt records", () => {
        const fx = fixture();
        const board = comparison(fx);
        const initialized = spawnSync("git", ["init", "-b", "main"], {cwd: fx.root, env: fx.env, encoding: "utf8"});
        expect(initialized.status, initialized.stderr).toBe(0);
        const input = join(fx.stateRoot, "tmp", "design-approval.json");
        mkdirSync(dirname(input), {recursive: true});
        const confirmed = {approved_variant: "A", feedback: "Keep the content order.", screen: "Checkout"};
        for (const invalid of [null, {...confirmed, extra: true}, {...confirmed, feedback: " "}, {...confirmed, screen: ""}, {...confirmed, approved_variant: "I"}]) {
            writeFileSync(input, JSON.stringify(invalid));
            expect(run(fx, ["approval", "write", board.designDir, input], {}).status).toBe(1);
            expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
        }
        writeFileSync(input, JSON.stringify(confirmed));
        const outside = join(fx.root, "approval.json");
        writeFileSync(outside, JSON.stringify(confirmed));
        const unmanaged = run(fx, ["approval", "write", board.designDir, outside], {});
        expect(unmanaged.status).toBe(1);
        expect(unmanaged.stderr).toContain("managed");
        rmSync(board.images[0]!);
        expect(run(fx, ["approval", "write", board.designDir, input], {}).status).toBe(1);
        writeFileSync(board.images[0]!, "not an image");
        expect(run(fx, ["approval", "write", board.designDir, input], {}).status).toBe(1);
        writeFileSync(board.images[0]!, TINY_PNG);
        json(run(fx, ["approval", "write", board.designDir, input], {}));
        withProjectWrite(fx.stateRoot, "owner-repo", (db, id) => {
            db.run("UPDATE parax_designs SET meta_json = '{broken' WHERE project_id = ?", [id]);
        });
        expect(run(fx, ["approval", "read", board.designDir], {}).status).toBe(1);
        expect(run(fx, ["approval", "write", board.designDir, input], {}).status).toBe(0);
        expect(json(run(fx, ["approval", "read", board.designDir], {}))).toMatchObject(confirmed);
    });

    test("parses every Design command family and rejects unknown actions", () => {
        for (const args of [
            ["approval", "list"],
            ["feedback", "read", "/designs/checkout-20260910", "board-id"],
            ["feedback", "clear-pending", "/designs/checkout-20260910", "board-id"],
            ["approval", "read", "/designs/checkout-20260910"],
            ["approval", "write", "/designs/checkout-20260910", "/tmp/approval.json"],
            ["board", "reload", "/designs/checkout-20260910", "board-id"],
            ["system", "check"],
            ["system", "write"],
            ["finalized", "prepare", "checkout"],
            ["finalized", "write", "/designs/checkout", "/input.json", "/staged.html"],
            ["finalized", "read", "/designs/checkout"],
            ["finalized", "list"],
            ["audit", "bootstrap-status"],
            ["audit", "bootstrap-decline"],
            ["audit", "bootstrap-clear"],
            ["audit", "baseline-list"],
            ["audit", "report-create", "/scope.json"],
            ["audit", "report-read", "/report.md"],
            ["audit", "report-section", "/report.md", "First Impression", "/section.json"],
            ["audit", "report-finding", "/report.md", "FINDING-001", "/finding.json"],
            ["audit", "report-scores", "/report.md", "baseline", "/scores.json"],
            ["audit", "report-finalize", "/report.md"],
            ["audit", "baseline-read", "/baseline.json"],
            ["audit", "baseline-write", "/report.md"],
            ["taste", "show"],
            ["taste", "approved", "/designs/variant-C.png"],
            ["taste", "rejected", "/designs/variant-C.png", "--reason", "fonts: Geist"],
            ["daemon-run", "--marker", DESIGN_DAEMON_MARKER, "--runtime-version", "test-version", "--state-file", "state.json"],
        ]) {
            expect(parseDesignArgv(args)).toMatchObject({ok: true});
        }
        for (const args of [
            ["run", "create"], ["system", "check", "extra"],
            ["feedback", "unknown"],
            ["approval", "unknown"],
            ["board", "unknown"],
            ["board", "reload", "/designs/checkout-20260910", "b-20260910-120000-abcdef", "extra"],
            ["board", "reload", "/designs/checkout-20260910"],
            ["system", "unknown"],
            ["finalized", "unknown"],
            ["finalized", "dependencies", "/designs/checkout"],
            ["audit", "unknown"],
            ["audit", "add-screenshot", "/report.md"],
            ["taste", "unknown"],
            ["daemon-run"],
        ]) {
            expect(parseDesignArgv(args)).toMatchObject({ok: false});
        }
    });

    test("board reload rejects another project's directory before looking up the daemon", () => {
        const fx = fixture();
        const other = join(fx.stateRoot, "projects", "other-repo", "designs", "checkout-20260910");
        const result = run(fx, ["board", "reload", other, "b-20260910-120000-abcdef"], {});
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("expected the exact project design directory");
        expect(result.stdout).toBe("");
    });

    test("daemon-run requires the design marker and rejects invalid or extra arguments", () => {
        const args = ["daemon-run", "--state-file", "state.json", "--runtime-version", "test-version"];
        expect(parseDesignArgv(args)).toEqual({
            ok: false, error: `daemon-run requires --state-file, --runtime-version, and --marker ${DESIGN_DAEMON_MARKER}`,
        });
        expect(parseDesignArgv([...args, "--marker", DESIGN_DAEMON_MARKER])).toEqual({
            ok: true, value: {cmd: "daemon-run", stateFile: "state.json", runtimeVersion: "test-version"},
        });
        for (const invalid of [
            [...args, "--marker"],
            [...args, "--marker", "wrong"],
            ["daemon-run", "--state-file", "", "--runtime-version", "test-version", "--marker", DESIGN_DAEMON_MARKER],
            ["daemon-run", "--state-file", "state.json", "--runtime-version", "", "--marker", DESIGN_DAEMON_MARKER],
            [...args, "--unknown", "value"],
            [...args, "--marker", DESIGN_DAEMON_MARKER, "extra"],
            ["daemon-run", "--state-file", "--runtime-version", "test-version", "extra", "--marker", DESIGN_DAEMON_MARKER],
            ["daemon-run", "--runtime-version", "--state-file", "state.json", "extra", "--marker", DESIGN_DAEMON_MARKER],
        ]) {
            expect(parseDesignArgv(invalid).ok).toBe(false);
        }
    });

    test("feedback preserves and validates its positional arguments", () => {
        const directory = "/designs/checkout-20260910";
        const boardId = "b-20260910-120000-abcdef";
        for (const action of ["read", "clear-pending"] as const) {
            expect(parseDesignArgv(["feedback", action, directory, boardId])).toEqual({
                ok: true, value: {cmd: "feedback", action, designDir: directory, boardId},
            });
        }
        for (const args of [
            ["feedback"], ["feedback", "read"], ["feedback", "read", directory],
            ["feedback", "read", directory, boardId, "extra"],
            ["feedback", "unknown", directory, boardId],
        ]) {
            expect(parseDesignArgv(args)).toEqual({ok: false, error: "feedback requires read or clear-pending <design-dir> <board-id>"});
        }
    });

    test("rejects invalid target and screenshot before requesting analysis", () => {
        const fx = fixture();
        const bad = join(fx.root, "bad.png");
        writeFileSync(bad, "not an image");
        for (const [mockup, screenshot] of [[bad, fx.image], [fx.image, bad]] as const) {
            const result = run(fx, ["verify", "--mockup", mockup, "--screenshot", screenshot], {});
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("unsupported or invalid image media bytes");
        }
    });

    test("stops system commands on a real Git error instead of using the current directory", () => {
        const fx = fixture();
        writeFileSync(join(fx.root, ".git"), "invalid gitfile\n");
        const result = run(fx, ["system", "check"], {});
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("invalid gitfile format");
        expect(result.stdout).toBe("");
    });

    test("always resolves the design system target from the project root", () => {
        const fx = fixture();
        const initialized = spawnSync("git", ["init", "-b", "main"], {cwd: fx.root, env: fx.env, encoding: "utf8"});
        expect(initialized.status, initialized.stderr).toBe(0);
        const root = join(fx.root, "src", "nested");
        mkdirSync(root, {recursive: true});
        const result = json(run({...fx, root}, ["system", "check"], {}));
        expect(result.target).toBe(join(realpathSync(fx.root), "DESIGN.md"));
    });

    test("records confirmed taste reasons through approved and rejected commands", () => {
        const fx = fixture();
        const board = comparison(fx);
        const initial = json(run(fx, ["taste", "show"], {}));
        expect(initial).toMatchObject({version: 1, updated_at: expect.any(String), sessions: []});
        expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
        const reason = "fonts: Geist; layouts: Dense grid";
        const rejected = json(run(fx, ["taste", "rejected", board.images[0]!, "--reason", reason], {}));
        expect((rejected.profile as {sessions: unknown[]}).sessions).toEqual([{ts: expect.any(String), action: "rejected", variant: board.images[0], reason}]);
        expect(json(run(fx, ["approval", "list"], {}))).toEqual({approvals: []});
        const shown = json(run(fx, ["taste", "show"], {}));
        expect((shown.dimensions as {fonts: {rejected: unknown[]}}).fonts.rejected).toEqual([{value: "Geist", confidence: expect.any(Number), approved_count: 0, rejected_count: 1, last_seen: expect.any(String)}]);
        const initialized = spawnSync("git", ["init", "-b", "main"], {cwd: fx.root, env: fx.env, encoding: "utf8"});
        expect(initialized.status, initialized.stderr).toBe(0);
        const input = join(fx.stateRoot, "tmp", "design-approval.json");
        mkdirSync(dirname(input), {recursive: true});
        writeFileSync(input, JSON.stringify({approved_variant: "C", feedback: "Keep C", screen: "Checkout"}));
        json(run(fx, ["approval", "write", board.designDir, input], {}));
        json(run(fx, ["approval", "read", board.designDir], {}));
        json(run(fx, ["taste", "approved", board.images[2]!], {}));
        const after = json(run(fx, ["taste", "show"], {}));
        expect(after.sessions).toHaveLength(2);
        expect((after.sessions as unknown[])[1]).toEqual({ts: expect.any(String), action: "approved", variant: board.images[2]});
        expect((after.dimensions as {fonts: {approved: unknown[]}}).fonts.approved).toEqual([]);
        expect((after.dimensions as {fonts: {rejected: unknown[]}}).fonts.rejected).toHaveLength(1);
    });

    test("rejects invalid taste arguments before creating the database", () => {
        const fx = fixture();
        const board = comparison(fx);
        for (const args of [
            ["taste", "show", "extra"], ["taste", "show", "--reason", ""], ["taste", "approved"],
            ["taste", "rejected", board.images[0]!, "--reason"],
            ["taste", "approved", board.images[0]!, "--reason", ""],
            ["taste", "rejected", board.images[0]!, "--other", "reason"],
        ]) {
            const result = run(fx, args, {});
            expect(result.status).toBe(2);
            expect(result.stdout).toBe("");
        }
        const relative = run(fx, ["taste", "approved", "variant-A.png"], {});
        expect(relative.status).toBe(1);
        expect(relative.stdout).toBe("");
        expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
    });

    test.each(["show", "approved", "rejected"])("taste %s leaves malformed profiles unchanged", (action) => {
        const fx = fixture();
        const board = comparison(fx);
        const project = join(fx.stateRoot, "projects/owner-repo");
        json(run(fx, ["taste", "approved", board.images[0]!], {}));
        withProjectWrite(fx.stateRoot, "owner-repo", (db, id) => {
            db.run("UPDATE parax_designs SET meta_json = '{broken' WHERE project_id = ?", [id]);
        });
        const args = action === "show" ? ["taste", action] : ["taste", action, board.images[0]!];
        const result = run(fx, args, {});
        expect(result.status).toBe(1);
        expect(result.stdout).toBe("");
        expect(projectRows(project, "SELECT meta_json FROM parax_designs")).toEqual([{meta_json: "{broken"}]);
    });

    test("checks the full stored taste before approving a choice without writing it", () => {
        const fx = fixture();
        const args = ["taste", "show", "--reason", "fonts: GEIST"];
        expect(json(run(fx, args, {}))).toEqual({conflicts: []});
        expect(existsSync(join(fx.stateRoot, "parax.db"))).toBe(false);
        const ts = "2020-01-01T00:00:00.000Z";
        const rejected = ["One", "Two", "Three", "Geist"].map(value => ({
            value, confidence: 0.75, last_seen: ts, approved_count: 0, rejected_count: 3,
        }));
        const empty = {approved: [], rejected: []};
        const meta = {version: 1, updated_at: ts, sessions: [],
            dimensions: {fonts: {approved: [], rejected}, colors: empty, layouts: empty, aesthetics: empty}};
        withProjectWrite(fx.stateRoot, "owner-repo", (db, project, user) =>
            saveDesign(db, project, user, {kind: "taste", runKey: null, meta}));
        const check = json(run(fx, args, {}));
        expect(check.conflicts).toEqual(['fonts: "Geist" was rejected with stored confidence 0.75.']);
        expect(json(run(fx, ["taste", "show", "--reason", "fonts: Other"], {}))).toEqual({conflicts: []});
        expect(projectRows(join(fx.stateRoot, "projects", "owner-repo"), "SELECT meta_json FROM parax_designs"))
            .toEqual([{meta_json: JSON.stringify(meta)}]);
    });

    test("prints a taste conflict while preserving both confirmed actions", () => {
        const fx = fixture();
        const board = comparison(fx);
        const ts = new Date().toISOString();
        const sessions = Array(3).fill({ts, action: "rejected", variant: board.images[0], reason: "fonts: Geist"});
        const rejected = [{value: "Geist", confidence: 0.75, last_seen: ts, approved_count: 0, rejected_count: 3}];
        const empty = {approved: [], rejected: []};
        const meta = {version: 1, updated_at: ts, sessions,
            dimensions: {fonts: {approved: [], rejected}, colors: empty, layouts: empty, aesthetics: empty}};
        withProjectWrite(fx.stateRoot, "owner-repo", (db, project, user) =>
            saveDesign(db, project, user, {kind: "taste", runKey: null, meta}));
        const result = run(fx, ["taste", "approved", board.images[2]!, "--reason", "fonts: GEIST"], {});
        const payload = json(result);
        const conflict = 'fonts: "Geist" was rejected with stored confidence 0.75. Both preferences are retained.';
        expect(result.stderr).toBe(`NOTE: ${conflict}\n`);
        expect(payload.conflicts).toEqual([conflict]);
        const shown = json(run(fx, ["taste", "show"], {}));
        const fonts = (shown.dimensions as {fonts: {approved: unknown[]; rejected: unknown[]}}).fonts;
        expect(fonts.approved).toEqual([expect.objectContaining({value: "GEIST", approved_count: 1, rejected_count: 0})]);
        expect(fonts.rejected).toEqual([expect.objectContaining({value: "Geist", approved_count: 0, rejected_count: 3})]);
        expect(shown.sessions).toEqual([...sessions, {ts: expect.any(String), action: "approved", variant: board.images[2], reason: "fonts: GEIST"}]);
    });

});
