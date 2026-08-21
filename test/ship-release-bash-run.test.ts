/**
 * @fileoverview ship 发布步骤里那几段 bash —— 从产物现抽，造真状态真跑。
 *
 * ship 是唯一**真往外推东西**的技能（改版本号、提交、推送、建 PR），所以它的 bash
 * 判错的代价比别处大。版本号本身的算法在 `parax-version-bump` / `parax-next-version`
 * 两个命令里，已有测试（`test/version-tools.test.ts` 等）；**散文里没被测过的是把它们
 * 串起来的那几段**：
 *
 *  - `:836` 版本队列查询：退出码分三档（2 = 参数写错是 BUG，其它非 0 = 离线降级，
 *    0 = 正常）。分档塌掉的后果不对称 —— 把"参数写错"当成"离线"，会安静地跳过
 *    版本协调，而 BUG 一直在
 *  - `:942` 推送幂等：本地与远端同一个 commit 就跳过推送。判反了要么重复推、
 *    要么该推的不推
 *  - `:1001` 一次性提示：靠标记文件去重，写坏了会每次发布都唠叨
 *
 * 隔离：每个用例造自己的临时 git 仓库与 HOME，不碰真仓库。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/** 从产物现抽以某行开头的 bash 块。抽不到就抛 —— 结构变了要当场知道。 */
function extractBlock(startsWith: string, replace: Array<[string, string]> = []): string {
    const lines = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8").split("\n");
    const start = lines.findIndex((l) => l.trim().startsWith(startsWith));
    if (start < 0) {
        throw new Error(`ship/SKILL.md 里抽不到以「${startsWith}」开头的 bash 块`);
    }
    const end = lines.findIndex((l, i) => i > start && l.trim() === "```");
    if (end < 0) {
        throw new Error(`「${startsWith}」那段没有结束围栏`);
    }
    let blk = lines.slice(start, end).join("\n");
    for (const [from, to] of replace) {
        blk = blk.replaceAll(from, to);
    }
    return blk;
}

let repo = UNINITIALIZED_DIR;
let home = "";

function git(args: string[], cwd = repo): string {
    const p = Bun.spawnSync(["git", ...args], {
        cwd,
        env: {...process.env, HOME: home, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
        stdout: "pipe", stderr: "pipe",
    });
    return new TextDecoder().decode(p.stdout).trim();
}

function sh(script: string): {out: string; code: number} {
    const p = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        env: {...process.env, HOME: home, PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
        stdout: "pipe", stderr: "pipe",
    });
    return {out: new TextDecoder().decode(p.stdout).trim(), code: p.exitCode ?? -1};
}

beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "parax-ship-repo-"));
    home = mkdtempSync(join(tmpdir(), "parax-ship-home-"));
    git(["init", "-q", "-b", "main"]);
    writeFileSync(join(repo, "f.txt"), "x\n");
    git(["add", "."]);
    git(["commit", "-q", "-m", "seed"]);
});

afterEach(() => {
    for (const d of [repo, home]) {
        rmSync(d, {recursive: true, force: true});
    }
});

describe("版本队列查询：退出码分三档，不许塌成两档", () => {
    /** 把那段里的 next-version 调用换成一个可控退出码的假命令。 */
    function withFakeNextVersion(rc: number, stdout: string, stderr = ""): string {
        const blk = extractBlock("VERSION_FOR_QUEUE=");
        const fake = `_fake() { printf '%s' '${stdout}'; printf '%s' '${stderr}' >&2; return ${rc}; }`;
        return [
            'STATE=CLEAN CURRENT_VERSION=1.0.0.0 BASE_VERSION=0.9.0.0 BUMP_LEVEL=patch',
            fake,
            blk.replace(/bun \$\{PARAX_ROOT\}\/bin\/parax-next-version\.ts[^\n]*2>"\$QUEUE_ERR"/,
                '_fake 2>"$QUEUE_ERR"'),
            'echo "___NEW=$NEW_VERSION"',
            'echo "___JSON=$QUEUE_JSON"',
        ].join("\n");
    }

    test("退出码 0：正常拿到版本号", () => {
        const {out} = sh(withFakeNextVersion(0, '{"version":"1.0.1.0"}'));
        expect(out).toContain("___NEW=1.0.1.0");
    });

    test("退出码 2（参数写错）→ 报 BUG 并把 stderr 打出来，不当成离线", () => {
        // 塌成"离线"的话,版本协调被安静跳过,而参数写错这个 BUG 一直在。
        const {out} = sh(withFakeNextVersion(2, "", "unknown flag --bogus"));
        expect(out, "没把参数错误标成 BUG").toContain("BUG");
        expect(out, "没把 stderr 内容打出来,用户看不到错在哪").toContain("unknown flag --bogus");
        expect(out, "参数错误被当成了离线降级").not.toContain('"offline":true');
    });

    test("退出码 1（网络等）→ 降级成 offline，不报 BUG", () => {
        const {out} = sh(withFakeNextVersion(1, ""));
        expect(out).toContain('___JSON={"offline":true}');
        expect(out, "把网络失败误报成 BUG").not.toContain("BUG");
    });

    test("离线时拿不到版本号（后续步骤据此走降级路）", () => {
        const {out} = sh(withFakeNextVersion(1, ""));
        expect(out).toContain("___NEW=");
        expect(out).not.toMatch(/___NEW=\d/);
    });

    test("already-bumped reruns recompute the desired slot from the unchanged base", () => {
        const text = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        const stepStart = text.indexOf("## Step 12: Version bump");
        const stepEnd = text.indexOf("\n## ", stepStart + 1);
        expect(stepStart).toBeGreaterThan(-1);
        expect(stepEnd).toBeGreaterThan(stepStart);
        const step = text.slice(stepStart, stepEnd);
        const assignment = step.match(/^\s*VERSION_FOR_QUEUE=.*$/m)?.[0]?.trim();
        expect(assignment, "Step 12 has no queue-basis assignment").toBeDefined();
        const {out} = sh([
            "CURRENT_VERSION=1.0.0.0 BASE_VERSION=0.9.0.0",
            assignment!,
            'echo "___Q=$VERSION_FOR_QUEUE"',
        ].join("\n"));
        expect(out).toContain("___Q=0.9.0.0");
        expect(step).not.toContain('VERSION_FOR_QUEUE="$CURRENT_VERSION"');
    });

    test("临时文件用完就删,不留垃圾", () => {
        const blk = extractBlock("VERSION_FOR_QUEUE=");
        expect(blk, "mktemp 出来的文件没清").toContain('rm -f "$QUEUE_ERR"');
    });
});

describe("推送幂等：本地与远端同一个提交就不重复推", () => {
    function pushCheck(branch: string): string {
        return extractBlock("git fetch origin <branch-name>", [["<branch-name>", branch]]);
    }

    test("没有远端 → PUSH_NEEDED", () => {
        expect(sh(pushCheck("main")).out).toContain("PUSH_NEEDED");
    });

    test("远端与本地一致 → ALREADY_PUSHED", () => {
        const bare = mkdtempSync(join(tmpdir(), "parax-ship-bare-"));
        git(["init", "-q", "--bare"], bare);
        git(["remote", "add", "origin", bare]);
        git(["push", "-q", "-u", "origin", "main"]);
        const {out} = sh(pushCheck("main"));
        expect(out, "已经推过了却说还要推 —— 会重复推一次").toContain("ALREADY_PUSHED");
        rmSync(bare, {recursive: true, force: true});
    });

    test("本地领先远端 → PUSH_NEEDED", () => {
        const bare = mkdtempSync(join(tmpdir(), "parax-ship-bare-"));
        git(["init", "-q", "--bare"], bare);
        git(["remote", "add", "origin", bare]);
        git(["push", "-q", "-u", "origin", "main"]);
        writeFileSync(join(repo, "g.txt"), "y\n");
        git(["add", "."]);
        git(["commit", "-q", "-m", "more"]);
        const {out} = sh(pushCheck("main"));
        expect(out, "本地有新提交却说已推过 —— 该推的不推").toContain("PUSH_NEEDED");
        rmSync(bare, {recursive: true, force: true});
    });

    test("两个 sha 都打出来,便于人工核对", () => {
        // 只打结论不打依据的话,判错时没法回溯。
        const {out} = sh(pushCheck("main"));
        expect(out).toMatch(/LOCAL: [0-9a-f]{7,}/);
        expect(out).toMatch(/REMOTE: (none|[0-9a-f]{7,})/);
    });
});

describe("一次性提示：靠标记文件去重", () => {
    function nudge(): string {
        return extractBlock('_NUDGE_MARKER="$HOME/.parax/.plan-tune-nudge-shown"');
    }

    test("第一次发布：提示出现，并留下标记", () => {
        Bun.spawnSync(["mkdir", "-p", join(home, ".parax")]);
        const {out} = sh(nudge());
        expect(out).toContain("Run /plan-tune to opt in");
        expect(existsSync(join(home, ".parax", ".plan-tune-nudge-shown")), "没留下标记 —— 下次还会再提示").toBe(true);
    });

    test("第二次：标记在了就不再提示", () => {
        Bun.spawnSync(["mkdir", "-p", join(home, ".parax")]);
        sh(nudge());
        const {out} = sh(nudge());
        expect(out, "每次发布都唠叨一遍").toBe("");
    });

    test("已经开了提问调优 → 一次都不提示", () => {
        // 已经开了还提示"要不要开",是明显的噪音。
        Bun.spawnSync(["mkdir", "-p", join(home, ".parax")]);
        writeFileSync(join(home, ".parax", "config.json"), '{"question_tuning":"true"}\n');
        const {out} = sh(nudge());
        expect(out).toBe("");
    });
});

describe("散文自己声明的两件事要对得上", () => {
    test("版本逻辑确实在被测的命令里，不是散文自己算", () => {
        // 散文说"确定性的版本状态逻辑在已测的 parax-version-bump CLI 里"。
        // 若哪天散文自己算版本号,这句话就成了假承诺。
        const text = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        expect(text).toMatch(/deterministic version-state logic is the tested \*\*`parax-version-bump`\*\* CLI/);
        expect(text).toContain("bin/parax-version-bump.ts");
    });

    test("那两个命令真有测试（散文的「已测」不是空话）", () => {
        const tests = [...new Bun.Glob("test/*.test.ts").scanSync({cwd: ROOT})]
            .map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");
        expect(tests, "parax-version-bump 没有测试,散文那句「tested」是假的").toContain("parax-version-bump");
        expect(tests, "parax-next-version 没有测试").toContain("parax-next-version");
    });
});
