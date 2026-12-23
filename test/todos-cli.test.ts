/**
 * @fileoverview 验证共享待办命令的固定路径、严格输入和真实生命周期
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

import {parseTodosArgv} from "../bin/parax-todos.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-todos.ts");
const dirs: string[] = [];

type Fixture = {root: string; repo: string; home: string; target: string};
type Result = {status: number; stdout: string; stderr: string};

/**
 * 创建隔离待办仓库
 * @returns 仓库、HOME 和目标路径
 */
function fixture(): Fixture {
    const root = mkdtempSync(join(tmpdir(), "parax-todos-cli-"));
    dirs.push(root);
    const repo = join(root, "repo");
    const home = join(root, "home");
    mkdirSync(repo, {recursive: true});
    mkdirSync(home, {recursive: true});
    const initialized = Bun.spawnSync(["git", "init", "-q", repo], {stderr: "pipe"});
    expect(initialized.exitCode, initialized.stderr.toString()).toBe(0);
    return {root, repo, home, target: join(repo, "TODOS.md")};
}

/**
 * 写入规范的临时语义 JSON
 * @param fx 隔离夹具
 * @param name 文件名
 * @param value JSON 对象
 * @returns 临时文件路径
 */
function writeInput(fx: Fixture, name: string, value: unknown): string {
    const path = join(fx.root, name);
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
    return path;
}

/**
 * 运行待办命令
 * @param fx 隔离夹具
 * @param args 命令参数
 * @returns 命令结果
 */
function run(fx: Fixture, args: string[]): Result {
    const result = spawnSync("bun", [CLI, ...args], {
        cwd: fx.repo,
        encoding: "utf8",
        timeout: 20_000,
        env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
    });
    return {status: result.status ?? -1, stdout: result.stdout ?? "", stderr: result.stderr ?? ""};
}

/**
 * 构建完整待办项
 * @returns 待办字段
 */
function item(): Record<string, string> {
    return {
        component: "Review",
        title: "Preserve the recovery marker",
        what: "Keep the selected recovery marker stable.",
        why: "A changed marker would detach the work from its source decision.",
        context: "The review workflow records this after an explicit Add decision.",
        effort: "S",
        priority: "P1",
        sourceKey: "review:main:T7",
    };
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("TODOS CLI", () => {
    test("parses only the seven fixed commands and JSON path arguments", () => {
        for (const command of ["check", "init", "stats"] as const) {
            expect(parseTodosArgv([command])).toEqual({ok: true, value: {command}});
            expect(parseTodosArgv([command, "extra"])).toMatchObject({ok: false});
        }
        for (const command of ["add", "annotate-fixed", "complete", "reorganize"] as const) {
            expect(parseTodosArgv([command, "input.json"]))
                .toEqual({ok: true, value: {command, input: "input.json"}});
            expect(parseTodosArgv([command])).toMatchObject({ok: false});
            expect(parseTodosArgv([command, "one.json", "two.json"]))
                .toMatchObject({ok: false});
        }
        expect(parseTodosArgv(["replace", "staged.md"])).toMatchObject({ok: false});
        expect(parseTodosArgv(["check", "--target", "TODOS.md"])).toMatchObject({ok: false});
        expect(parseTodosArgv(["unknown"])).toMatchObject({ok: false});
    });

    test("creates, reads, annotates, completes, and counts through real subprocesses", () => {
        const fx = fixture();
        const missing = run(fx, ["check"]);
        expect(missing.status).toBe(3);
        expect(JSON.parse(missing.stdout)).toEqual({status: "missing", target: fx.target});

        const addInput = writeInput(fx, "add.json", item());
        const added = run(fx, ["add", addInput]);
        expect(added.status, `${added.stdout}\n${added.stderr}`).toBe(0);
        const id = (JSON.parse(added.stdout) as {id: string}).id;
        expect(readFileSync(fx.target, "utf8")).toContain(`parax-todo-id: ${id}`);

        const checked = run(fx, ["check"]);
        expect(checked.status, checked.stderr).toBe(0);
        const snapshot = JSON.parse(checked.stdout) as Record<string, unknown>;
        expect(Object.keys(snapshot)).toEqual(["status", "target", "content", "open", "completed"]);
        expect(snapshot).toMatchObject({
            status: "canonical",
            target: fx.target,
            open: [{id, component: "Review", completed: null}],
            completed: [],
        });

        const fixedInput = writeInput(fx, "fixed.json", {
            id,
            skill: "review",
            branch: "feature/recovery",
            date: "2026-08-24",
        });
        const fixed = run(fx, ["annotate-fixed", fixedInput]);
        expect(fixed.status, fixed.stderr).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toContain("pending ship");

        const completeInput = writeInput(fx, "complete.json", {
            id,
            version: "2.4.1",
            date: "2026-08-25",
        });
        const completed = run(fx, ["complete", completeInput]);
        expect(completed.status, completed.stderr).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toContain("**Completed:** v2.4.1 (2026-08-25)");
        expect(JSON.parse(run(fx, ["stats"]).stdout)).toEqual({
            open: 0,
            completed: 1,
            priorities: {P0: 0, P1: 0, P2: 0, P3: 0, P4: 0},
        });
    });

    test("initializes the fixed root file idempotently", () => {
        const fx = fixture();
        expect(run(fx, ["init"])).toMatchObject({status: 0});
        expect(readFileSync(fx.target, "utf8")).toBe("# TODOS\n\n## Completed\n");
        expect(JSON.parse(run(fx, ["init"]).stdout)).toEqual({
            changed: false,
            status: "canonical",
        });
    });

    test("serializes TODO read-modify-write operations", async () => {
        const fx = fixture();
        const inputPath = writeInput(fx, "add.json", item());
        const lockPath = `${fx.target}.lock`;
        mkdirSync(lockPath);
        writeFileSync(join(lockPath, "owner.json"), `${JSON.stringify({
            pid: process.pid,
            token: "todos-cli-test",
            createdAt: Date.now(),
        })}\n`);
        const child = Bun.spawn([process.execPath, CLI, "add", inputPath], {
            cwd: fx.repo,
            env: {...process.env, HOME: fx.home, PARAX_STATE_ROOT: join(fx.home, ".parax")},
            stdout: "pipe",
            stderr: "pipe",
        });
        const error = new Response(child.stderr).text();
        try {
            const state = await Promise.race([
                child.exited.then(() => "exited" as const),
                Bun.sleep(100).then(() => "waiting" as const),
            ]);
            expect(state).toBe("waiting");
        } finally {
            rmSync(lockPath, {recursive: true, force: true});
        }
        expect(await child.exited, await error).toBe(0);
        expect(readFileSync(fx.target, "utf8")).toContain("Preserve the recovery marker");
    });

    test("accepts a regular temporary input outside the repository", () => {
        const fx = fixture();
        const inputPath = writeInput(fx, "outside-repository.json", item());
        expect(inputPath.startsWith(fx.repo)).toBe(false);
        const result = run(fx, ["add", inputPath]);
        expect(result.status, result.stderr).toBe(0);
        expect(existsSync(fx.target)).toBe(true);
    });

    test("writes the same backlog when add input fields are reordered", () => {
        const ordered = fixture();
        const reordered = fixture();
        const {title, component, ...rest} = item();
        expect(run(ordered, ["add", writeInput(ordered, "input.json", item())]).status).toBe(0);
        expect(run(reordered, ["add", writeInput(reordered, "input.json", {title, component, ...rest})]).status).toBe(0);
        expect(readFileSync(reordered.target, "utf8")).toBe(readFileSync(ordered.target, "utf8"));
    });

    test("rejects malformed temporary inputs before writing", () => {
        const cases: Array<{name: string; body: string | Buffer}> = [
            {name: "invalid.json", body: "{\n"},
            {name: "unknown.json", body: `${JSON.stringify({...item(), surprise: "no"}, null, 2)}\n`},
            {name: "wrong-type.json", body: `${JSON.stringify({...item(), priority: 1}, null, 2)}\n`},
            {name: "invalid-utf8.json", body: Buffer.from([0xc3, 0x28])},
        ];
        for (const entry of cases) {
            const fx = fixture();
            const path = join(fx.root, entry.name);
            writeFileSync(path, entry.body);
            const result = run(fx, ["add", path]);
            expect(result.status, entry.name).toBe(2);
            expect(result.stdout, entry.name).toBe("");
            expect(existsSync(fx.target), entry.name).toBe(false);
        }
    });

    test.each([
        ["compact.json", `${JSON.stringify(item())}\n`],
        ["crlf.json", `${JSON.stringify(item(), null, 2).replaceAll("\n", "\r\n")}\r\n`],
        ["missing-newline.json", JSON.stringify(item(), null, 4)],
    ])("accepts %s when all required fields are present", (name, body) => {
        const fx = fixture();
        const path = join(fx.root, name);
        writeFileSync(path, body);
        const result = run(fx, ["add", path]);
        expect(result.status, result.stderr).toBe(0);
        expect(existsSync(fx.target)).toBe(true);
    });

    test("accepts a symlinked semantic input and rejects a directory input", () => {
        const linked = fixture();
        const real = writeInput(linked, "real.json", item());
        const link = join(linked.root, "linked.json");
        symlinkSync(real, link);
        const result = run(linked, ["add", link]);
        expect(result.status, result.stderr).toBe(0);
        expect(existsSync(linked.target)).toBe(true);

        const directory = fixture();
        const inputDir = join(directory.root, "input.json");
        mkdirSync(inputDir);
        expect(run(directory, ["add", inputDir])).toMatchObject({status: 2, stdout: ""});
        expect(existsSync(directory.target)).toBe(false);
    });

    test("fails closed for malformed and non-regular formal candidates", () => {
        const malformed = fixture();
        const original = "# TODO\n\n- [ ] keep this item\n";
        writeFileSync(malformed.target, original);
        const checked = run(malformed, ["check"]);
        expect(checked.status).toBe(2);
        expect(JSON.parse(checked.stdout)).toEqual({status: "invalid", target: malformed.target, content: original});
        expect(checked.stderr).toContain("TODOS.md is invalid");
        expect(readFileSync(malformed.target, "utf8")).toBe(original);

        const linked = fixture();
        const real = join(linked.root, "formal.md");
        writeFileSync(real, "# TODOS\n\n## Completed\n");
        symlinkSync(real, linked.target);
        const linkedCheck = run(linked, ["check"]);
        expect(linkedCheck.status).toBe(2);
        expect(linkedCheck.stdout).toBe("");
        expect(linkedCheck.stderr).toContain("regular file");
    });

    test("reorganize rewrites a malformed file from the listed items, keeps existing IDs, and then leaves it alone", () => {
        const fx = fixture();
        writeFileSync(fx.target, "# TODO\n\n- [ ] keep this item\n");
        const {sourceKey, ...fields} = item();
        const {component, title, ...details} = fields;
        const input = writeInput(fx, "reorganize.json", {
            completed: [
                {...fields, component: "Docs", title: "Old note", sourceKey: "docs:old", version: "1.0.0", date: "2026-10-01"},
            ],
            open: [
                {title, component, ...details, id: "todo-existing-0001"},
                {...fields, component: "Ship", title: "Record the release", sourceKey, fixed: {date: "2026-10-20", branch: "main", skill: "review"}},
            ],
        });
        const result = run(fx, ["reorganize", input]);
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({changed: true, status: "canonical"});
        const checked = run(fx, ["check"]);
        expect(checked.status, checked.stderr).toBe(0);
        const snapshot = JSON.parse(checked.stdout);
        expect(snapshot.open.map((entry: {id: string}) => entry.id)).toContain("todo-existing-0001");
        expect(snapshot.open.map((entry: {title: string}) => entry.title).sort()).toEqual(["Preserve the recovery marker", "Record the release"]);
        expect(snapshot.open.find((entry: {title: string}) => entry.title === "Record the release").fixed).toBe("review on main (2026-10-20), pending ship");
        expect(snapshot.completed.map((entry: {completed: string}) => entry.completed)).toEqual(["v1.0.0 (2026-10-01)"]);
        const before = readFileSync(fx.target, "utf8");
        const repeated = run(fx, ["reorganize", input]);
        expect(repeated.status, repeated.stderr).toBe(0);
        expect(JSON.parse(repeated.stdout)).toEqual({changed: false, status: "canonical"});
        expect(readFileSync(fx.target, "utf8")).toBe(before);
    });

    test.each([
        ["open", {title: undefined}, "item field 'title'"],
        ["completed", {date: "2026-10-01"}, "item field 'version'"],
        ["completed", {version: "1.0.0"}, "item field 'date'"],
        ["open", {fixed: {skill: 7, branch: "main", date: "2026-10-01"}}, "fixed field 'skill'"],
        ["open", {fixed: {skill: "review", date: "2026-10-01"}}, "fixed field 'branch'"],
        ["open", {fixed: {skill: "review", branch: "main", date: ["2026-10-01"]}}, "fixed field 'date'"],
    ] as const)("reorganize names invalid %s fields in %j and preserves the original", (state, changes, field) => {
        const fx = fixture();
        const original = "# TODO\n\n- [ ] keep this item\n";
        writeFileSync(fx.target, original);
        const input = {open: [], completed: [], [state]: [{...item(), ...changes}]};
        const result = run(fx, ["reorganize", writeInput(fx, "invalid.json", input)]);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain(`reorganize ${field}`);
        expect(readFileSync(fx.target, "utf8")).toBe(original);
    });

    test("reorganize refuses a missing file, duplicate IDs, bad identities, and unlisted fields", () => {
        const missing = fixture();
        const {sourceKey, ...fields} = item();
        const valid = writeInput(missing, "valid.json", {open: [{...fields, sourceKey}], completed: []});
        expect(run(missing, ["reorganize", valid]).status).toBe(2);
        expect(existsSync(missing.target)).toBe(false);

        for (const [name, open] of [
            ["duplicate.json", [{...fields, id: "todo-existing-0001"}, {...fields, title: "Second", id: "todo-existing-0001"}]],
            ["both.json", [{...fields, id: "todo-existing-0001", sourceKey}]],
            ["neither.json", [{...fields}]],
            ["unknown.json", [{...fields, sourceKey, surprise: "no"}]],
        ] as const) {
            const fx = fixture();
            const original = "# TODO\n\n- [ ] keep this item\n";
            writeFileSync(fx.target, original);
            const result = run(fx, ["reorganize", writeInput(fx, name, {open, completed: []})]);
            expect(result.status, name).toBe(2);
            expect(readFileSync(fx.target, "utf8"), name).toBe(original);
        }
    });
});
