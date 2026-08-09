/**
 * @fileoverview /ship 第 3 步「合并基线」—— 从产物现抽，用真 git 仓库跑。
 *
 * ## 这一步此前一条测试都没有
 *
 * ship 共 17 步，8 步有真代理 E2E；第 3、13、15、17 步**连一条免费测试都没有**
 * （逐步对照 `test/` 全目录查实）。这四步都真改东西，第 3 步排最前，也最隐蔽。
 *
 * ## 原来的写法：fetch 失败时，测试跑在没合并的代码上
 *
 * 原文是 `git fetch origin <base> && git merge origin/<base> --no-edit`。
 * `&&` 短路：fetch 失败（断网、远端没这个分支、认证过期）时 merge **根本不跑**，
 * 而整行只是像任何命令一样退出非零 —— 散文里只交代了「有冲突」和「已是最新」两种，
 * **没有第三种**。
 *
 * 后果：流程继续往下 → 第 4-5 步在**未合并**的分支上跑测试 → 绿 → 一路推到 PR。
 * 而这一步的标题就写着 `BEFORE tests`：合并的全部意义就是让测试跑在合并后的状态上。
 *
 * 隔离仓库实测（远端指向不存在的路径）：
 *
 *   git fetch origin main && git merge origin/main --no-edit
 *   → 退出码 128，提交数仍是 1（没合），流程无从分辨这是 fetch 挂了还是别的
 *
 * ## 上游同一处逐字相同
 *
 * `~/.cache/parax-gstack-ref/ship/SKILL.md:1009` 与原来的 parax 一模一样，
 * 同样只写了冲突与已是最新两种。**两边同源、同一个洞** —— 不能拿它当标准，
 * 这条是往前走一步。
 *
 * ## 手段：散文 bash 现抽真跑
 *
 * 按被验对象的类型选（散文里的 bash）。抽不到就抛 —— 散文改了形状要当场知道。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/** 从产物里抽第 3 步那段 bash。抽不到就抛。 */
function extractMergeBash(): string {
    const text = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
    const from = text.indexOf("## Step 3: Merge the base branch");
    if (from < 0) { throw new Error("ship/SKILL.md 里找不到第 3 步"); }
    const m = /```bash\n([\s\S]*?)```/.exec(text.slice(from));
    if (!m) { throw new Error("第 3 步没有 bash 块"); }
    return m[1]!;
}

let repo = UNINITIALIZED_DIR;
let remote = "";

/** 在临时仓库里跑那段（把 <base> 换成真分支名）。 */
function runMerge(base: string): {status: number; stdout: string; stderr: string} {
    const p = Bun.spawnSync(["bash", "-c", extractMergeBash().replaceAll("<base>", base)], {
        cwd: repo,
        env: {...process.env, GIT_TERMINAL_PROMPT: "0"},
        stdout: "pipe", stderr: "pipe",
    });
    const dec = new TextDecoder();
    return {
        status: p.exitCode,
        stdout: dec.decode(p.stdout).trim(),
        stderr: dec.decode(p.stderr).trim(),
    };
}

const git = (cwd: string, ...args: string[]): void => {
    const result = Bun.spawnSync(["git", ...args], {cwd, stdout: "ignore", stderr: "pipe",
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"}});
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    }
};
const log = (): string[] => new TextDecoder()
    .decode(Bun.spawnSync(["git", "log", "--oneline"], {cwd: repo, stdout: "pipe"}).stdout)
    .trim().split("\n").filter(Boolean);

beforeEach(() => {
    remote = mkdtempSync(join(tmpdir(), "parax-ship-remote-"));
    repo = mkdtempSync(join(tmpdir(), "parax-ship-repo-"));
    // 真远端:一个普通仓库,feature 分支从它拉出来。
    git(remote, "init", "-q", "-b", "main");
    writeFileSync(join(remote, "base.txt"), "v1\n");
    git(remote, "add", "."); git(remote, "commit", "-qm", "base v1");
    git(repo, "clone", "-q", remote, ".");
    // 被测 bash 自己执行 merge，不能借用开发者 HOME 里的全局 Git 身份。
    git(repo, "config", "user.name", "parax test");
    git(repo, "config", "user.email", "test@parax.invalid");
    git(repo, "checkout", "-q", "-b", "feature");
    writeFileSync(join(repo, "mine.txt"), "mine\n");
    git(repo, "add", "."); git(repo, "commit", "-qm", "my work");
});
afterEach(() => {
    for (const d of [repo, remote]) { rmSync(d, {recursive: true, force: true}); }
});

describe("fetch 失败时必须看得出来 —— 否则测试跑在没合并的代码上", () => {
    test("远端不可达 → 打出 FETCH_FAILED", () => {
        // 这是整段最要紧的一条。原来的 `fetch && merge` 在这里只是退出非零,
        // 与"合并冲突"等其它失败混在一起,流程无从分辨,会接着往下跑测试。
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        const r = runMerge("main");
        expect(`${r.stdout}\n${r.stderr}`, "fetch 挂了却没有可分辨的标记")
            .toContain("FETCH_FAILED");
    });

    test("远端不可达时不会误报「已合并」,提交历史没动", () => {
        // 直接钉后果:不管实现怎么写,这一条都要成立。
        const before = log().length;
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        runMerge("main");
        expect(log().length, "fetch 挂了却动了提交历史").toBe(before);
    });

    test("远端有,但那个分支不存在 → 同样打 FETCH_FAILED", () => {
        const r = runMerge("no-such-branch");
        expect(`${r.stdout}\n${r.stderr}`).toContain("FETCH_FAILED");
    });
});

describe("正常路径", () => {
    test("基线有新提交 → 真的合进来了", () => {
        writeFileSync(join(remote, "base.txt"), "v2\n");
        git(remote, "add", "."); git(remote, "commit", "-qm", "base v2");
        const before = log().length;
        const r = runMerge("main");
        expect(r.stdout, "正常合并却打了失败标记").not.toContain("FETCH_FAILED");
        expect(log().length, "没有合进来").toBeGreaterThan(before);
        expect(readFileSync(join(repo, "base.txt"), "utf8").trim(), "合进来的不是最新内容").toBe("v2");
    });

    test("已经是最新 → 安静通过，不打失败标记", () => {
        const r = runMerge("main");
        expect(r.stdout).not.toContain("FETCH_FAILED");
        expect(r.status, "已是最新却非零退出").toBe(0);
    });

    test("有冲突 → 冲突留在工作区，交给散文那条规则处理", () => {
        // 散文说:简单的自动解,复杂的 STOP 并展示。这里只钉"冲突真的暴露出来了",
        // 不钉模型怎么选 —— 那是它的判断,不是这段 bash 的职责。
        writeFileSync(join(remote, "base.txt"), "theirs\n");
        git(remote, "add", "."); git(remote, "commit", "-qm", "base theirs");
        writeFileSync(join(repo, "base.txt"), "mine\n");
        git(repo, "add", "."); git(repo, "commit", "-qm", "mine conflicting");
        const r = runMerge("main");
        expect(r.stdout, "冲突时不该打 fetch 失败").not.toContain("FETCH_FAILED");
        const status = new TextDecoder().decode(
            Bun.spawnSync(["git", "status", "--porcelain"], {cwd: repo, stdout: "pipe"}).stdout);
        expect(status, "冲突没暴露出来").toMatch(/^(UU|AA)/m);
    });
});

describe("散文把三种结果都交代了", () => {
    const step3 = (): string => {
        const t = readFileSync(join(ROOT, "skills/ship/SKILL.md"), "utf8");
        const from = t.indexOf("## Step 3: Merge the base branch");
        return t.slice(from, t.indexOf("\n---", from));
    };

    test("fetch 失败那种要 STOP，且写明为什么不能往下跑", () => {
        // 只打标记不说怎么办,模型多半会当成普通失败继续往下。
        const s = step3();
        expect(s, "没交代 FETCH_FAILED 怎么办").toMatch(/If `FETCH_FAILED`/);
        expect(s, "没要求停").toMatch(/\*\*STOP\.\*\*/);
        expect(s, "没说清为什么不能继续 —— 后人会觉得这条太严而放宽")
            .toMatch(/would run against code\s*that never saw the base/);
    });

    test("另外两种也还在", () => {
        expect(step3()).toMatch(/If there are merge conflicts/);
        expect(step3()).toMatch(/If already up to date/);
    });

    test("写明了为什么用 if 而不是 &&", () => {
        // 不写理由,后人会觉得 `fetch && merge` 更短而改回去。
        expect(step3()).toMatch(/short-circuits/);
    });
});

/*
 * ## FETCH_FAILED 必须出现在那份**排他**的停止清单里
 *
 * 2026-08-10 查出的真矛盾（Codex 读散文报出，逐条复核确认）：
 *   skills/ship/SKILL.md「**Only stop for:**」是排他清单，原先 8 条**没有 FETCH_FAILED**
 *   同一文件 Step 6 却写着「If FETCH_FAILED: **STOP.** … Do NOT continue to the tests —
 *   they would run against code that never saw the base.」
 *
 * 后果最重：模型读排他清单，会把 FETCH_FAILED 当成「不该停」，接着跑测试 ——
 * 而那批测试跑在一份从没合过基线的代码上，**全绿也没有意义**，ship 照样往下发。
 *
 * 现有测试只验了 bash 会打出 FETCH_FAILED（上面那几条），
 * **没有一条验散文让不让停**。这一组补的就是那一半。
 */
describe("★ FETCH_FAILED 是停止条件，不能只在 Step 6 单方面声明", () => {
    const shipMd = (): string =>
        readFileSync(join(ROOT, "skills", "ship", "SKILL.md"), "utf8");

    /** 那份排他清单：从 `**Only stop for:**` 到 `**Never stop for:**`。 */
    function stopList(): string {
        const md = shipMd();
        const from = md.indexOf("**Only stop for:**");
        expect(from, "找不到「Only stop for」那份清单").toBeGreaterThan(-1);
        const to = md.indexOf("**Never stop for:**", from);
        expect(to, "清单没有结束锚").toBeGreaterThan(from);
        return md.slice(from, to);
    }

    test("切得到那份清单（判据没空转）", () => {
        expect(stopList().length).toBeGreaterThan(200);
    });

    test("★ FETCH_FAILED 在排他清单里", () => {
        expect(stopList(), "排他清单里没有 FETCH_FAILED —— 模型会当它不该停，继续跑测试")
            .toContain("FETCH_FAILED");
    });

    test("★ 写明了为什么要停 —— 少了理由，下一个人会当它多余删掉", () => {
        expect(stopList(), "没写清基线没合上时测试为什么没意义")
            .toMatch(/never saw the base/);
    });

    test("★ Step 6 那侧的 STOP 还在 —— 否则改的是孤句", () => {
        const md = shipMd();
        expect(md, "Step 6 的 FETCH_FAILED STOP 指令没了").toMatch(/If `FETCH_FAILED`:\*\* \*\*STOP\.\*\*/);
        expect(md, "没写清不许继续跑测试").toMatch(/Do NOT continue to the tests/);
    });
});
