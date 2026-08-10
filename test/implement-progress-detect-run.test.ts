/**
 * @fileoverview /implement 第 2.2 步「这次进来时，已经做到哪了」—— 从产物现抽，真跑。
 *
 * ## 为什么这一步值得单独守
 *
 * `/implement` 每次进来（第一次跑、以及中断后再进来）都要先判断分支上已经做了多少，
 * 然后**只补没做的那些**。判断的依据是这一行：
 *
 *   `skills/implement/SKILL.md:893`
 *   DIFF_BASE=$(git merge-base origin/<base> HEAD 2>/dev/null || git merge-base <base> HEAD 2>/dev/null || echo "")
 *
 * 它有三种结果，散文明写 **"do NOT conflate the first two"**：
 *
 *   空          → 分支 diff **未知**，不是空。"NOT evidence that nothing was built."
 *                 只能退回去看盘上的测试判断，**绝不能因此重头再做一遍**。
 *   等于 HEAD   → 分支没分叉，还没提交过；进度在未提交的改动里。
 *   其它        → 这就是分支基线，读它的 diff。
 *
 * 前两种混起来的后果是**已经做完的活被当成没做**：第一种被当成"什么都没建"，
 * 于是从头再来 —— 覆盖掉或重复掉已完成的实现。这是这个 skill 唯一会真正毁东西的失效方向。
 *
 * ## 上游没有这块业务，而它同类写法有这个洞
 *
 * gstack **根本没有 implement 这个技能**（70 个技能里没有对应的）。它的 `/review` 里
 * 同一个 merge-base 写法是：
 *
 *   `~/.cache/parax-gstack-ref/review/SKILL.md:852`
 *   git fetch origin <base> --quiet && DIFF_BASE=$(git merge-base origin/<base> HEAD) && ...
 *   "If no diff, output the same message and stop."
 *
 * 没有本地回退、没有空值检查，而且把"没有 diff"和"算不出来"混为一谈 —— 正是 parax
 * 这段散文明令禁止的那件事。`:1122`、`:1299` 也是裸写。所以这条不是对齐上游，
 * 是守住 parax 已经多做的那一步。
 *
 * ## 手段：散文里的 bash 现抽真跑
 *
 * 按被验对象的类型选。抽不到就抛 —— 散文改了形状要当场知道，而不是让这份测试
 * 悄悄测一段不存在的命令。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");
const skill = (): string => readFileSync(join(ROOT, "skills/implement/SKILL.md"), "utf8");

/**
 * 2.2 那一节的正文。
 *
 * 标题必须**整行相等**，不是前缀匹配 —— 前缀匹配会放过
 * `### 2.2 Detect progress (resume only)` 这种改法：首次进来时的进度检测被删掉，
 * 而这份文件全绿。而"首次进来也要检测"正是这一节标题里写着的
 * （every entry — first run and resume）。
 */
function section22(): string {
    const t = skill();
    const m = /^### 2\.2 Detect progress \(every entry — first run and resume\)$/m.exec(t);
    if (!m) { throw new Error("2.2 的标题不是原来那个 —— 「首次进来也要检测」可能被删了"); }
    const from = m.index;
    const end = t.indexOf("\n### ", from + 5);
    const body = end < 0 ? t.slice(from) : t.slice(from, end);
    if (body.trim().length < 400) { throw new Error(`2.2 正文太短(${body.length}),八成截错了`); }
    return body;
}

/**
 * 从产物里抽那一行。抽不到就抛。
 *
 * 它写在编号列表里的反引号内，不是 ```bash 块 —— 所以按内容特征抽，不按块抽。
 */
function extractDiffBaseLine(): string {
    // **必须限定在 2.2 里抽**:skill 里有两处 DIFF_BASE 赋值(`:558` 与 `:893`)。
    // 整篇搜第一个的话,2.2 那处退化而另一处完好时,真跑的判据会去跑另一段完好的命令,
    // 全绿而被验的那一处已经坏了。
    const m = /`(DIFF_BASE=\$\(git merge-base [^`]*)`/.exec(section22());
    if (!m) { throw new Error("2.2 里抽不到 DIFF_BASE 那一行"); }
    return m[1]!;
}

let repo = UNINITIALIZED_DIR;
let remote = "";

/**
 * 跑 git。**失败就抛** —— 原来吞掉退出码和 stderr，`clone` 在别的机器上挂掉时
 * `repo` 只是个空目录，而下面的判据仍会大半变绿（实测:没有仓库时 7 条行为判据过 5 条）。
 * 夹具悄悄退化比直接红危险得多:下一轮变异会把那些绿当成真覆盖。
 */
const git = (cwd: string, ...args: string[]): void => {
    const r = Bun.spawnSync(["git", ...args], {
        cwd, stdout: "pipe", stderr: "pipe",
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
    });
    if (r.exitCode !== 0) {
        throw new Error(`夹具里 git ${args.join(" ")} 挂了(code=${String(r.exitCode)}): ` +
            new TextDecoder().decode(r.stderr).trim());
    }
};

/**
 * 把抽出来的那行代进真仓库跑，回显 DIFF_BASE 的值。
 *
 * **整段必须以 0 退出** —— 原来只取 stdout，于是"空串"分不清是
 * "命令跑完了、正确降级到 `echo \"\"`" 还是 "根本没跑起来（不在仓库里、语法被改坏了）"。
 * 后者会让 `.toBe("")` 变成对一条从没执行过的路径的确认。
 */
function runDiffBase(base: string): string {
    const line = extractDiffBaseLine().replaceAll("<base>", base);
    // 赋值那行的退出码要**单独取**:末尾的 printf 总是成功,`p.exitCode` 拿到的是它的,
    // 赋值本身挂没挂完全看不见 —— 而 `|| echo ""` 兜的正是这个退出码。
    const p = Bun.spawnSync(["bash", "-c", `${line}\n_rc=$?\nprintf '%s\\n%s' "$_rc" "$DIFF_BASE"`], {
        cwd: repo, env: {...process.env, GIT_TERMINAL_PROMPT: "0"},
        stdout: "pipe", stderr: "pipe",
    });
    if (p.exitCode !== 0) {
        throw new Error(`抽出来那行没跑通(code=${String(p.exitCode)}): ` +
            new TextDecoder().decode(p.stderr).trim());
    }
    const [rc = "", ...rest] = new TextDecoder().decode(p.stdout).split("\n");
    if (rc !== "0") {
        throw new Error(`赋值那行以非零退出(rc=${rc}) —— 空串兜底没了,` +
            "任何 && 串起来的调用方或 set -e 环境都会当场断在这里");
    }
    return rest.join("\n");
}

/**
 * 当前 HEAD。**取不到就抛** —— 原来失败时返回空串，于是 `.toBe(head())` 退化成
 * `"" === ""`：同一条断言既被"分支没分叉"满足，也被"这儿根本没有仓库"满足。
 * 而"没分叉"正是这份文件要跟"未知"分开的那一种。
 */
function head(): string {
    const p = Bun.spawnSync(["git", "rev-parse", "HEAD"], {cwd: repo, stdout: "pipe", stderr: "pipe"});
    const out = new TextDecoder().decode(p.stdout).trim();
    if (p.exitCode !== 0 || out === "") {
        throw new Error(`夹具里取不到 HEAD(code=${String(p.exitCode)}) —— 仓库没建起来`);
    }
    return out;
}

describe.serial("三种结果必须分得开 —— 混前两种会让做完的活重头再来", () => {
    beforeEach(() => {
        remote = mkdtempSync(join(tmpdir(), "parax-impl-remote-"));
        repo = mkdtempSync(join(tmpdir(), "parax-impl-repo-"));
        git(remote, "init", "-q", "-b", "main");
        writeFileSync(join(remote, "base.txt"), "v1\n");
        git(remote, "add", "."); git(remote, "commit", "-qm", "base v1");
        git(repo, "clone", "-q", remote, ".");
    });
    afterEach(() => {
        for (const d of [repo, remote]) { rmSync(d, {recursive: true, force: true}); }
    });

    test("共享路径夹具由 serial 套件包住", () => {
        const source = readFileSync(import.meta.path, "utf8");
        expect(source).toContain('describe.serial("三种结果必须分得开');
    });
    test("算不出基线 → 空串（而不是某个看着像基线的值）", () => {
        // 这是最要命的一条。远端和本地都没有这个分支时,两次 merge-base 都失败,
        // 整行退到 `echo ""`。散文据此判"未知",若它吐出别的东西,那条判断就走错分支。
        git(repo, "checkout", "-q", "-b", "feature");
        expect(runDiffBase("no-such-branch-anywhere"), "算不出基线时没有退到空串").toBe("");
    });

    test("★ origin/<base> 不在但本地 <base> 在 → 走本地回退，算得出来", () => {
        // **这条原来是假的**:当初用 `git remote set-url` 造"远端不可达",而
        // `refs/remotes/origin/main` 是**本地引用**,改 URL 后它还在,
        // `git merge-base origin/main HEAD` 照样成功 —— 回退那一路一次都没被跑到。
        // 实测:把命令里的本地回退整段删掉,六种状态的结果逐字相同。
        // 真正能逼出回退的是把远端跟踪引用删掉。
        git(repo, "checkout", "-q", "-b", "feature");
        git(repo, "update-ref", "-d", "refs/remotes/origin/main");
        const probe = Bun.spawnSync(["git", "merge-base", "origin/main", "HEAD"],
            {cwd: repo, stdout: "ignore", stderr: "ignore"});
        expect(probe.exitCode, "夹具没造出「origin/<base> 解析不了」的状态,这条白测")
            .not.toBe(0);
        expect(runDiffBase("main"), "origin 那路挂了却没回退到本地基线").toBe(head());
    });

    test("远端 URL 坏掉不影响判断（远端跟踪引用还在）", () => {
        // 断网是常态,而 merge-base 读的是本地引用,不联网。这条钉住"断网不会
        // 把已知基线变成未知" —— 与上面那条是两种不同的失效。
        git(repo, "checkout", "-q", "-b", "feature");
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        expect(runDiffBase("main"), "远端 URL 坏了就算不出基线了").toBe(head());
    });

    test("远端和本地都没有那个分支 → 空串", () => {
        git(repo, "remote", "set-url", "origin", "/no/such/remote/at/all");
        git(repo, "checkout", "-q", "-b", "feature");
        expect(runDiffBase("nope"), "两边都算不出时没有退到空串").toBe("");
    });

    test("分支没分叉 → 等于 HEAD（第二种情形，与空串不是一回事）", () => {
        // 散文对这一种的处理是"去看未提交的改动",与"未知"完全不同的动作。
        git(repo, "checkout", "-q", "-b", "feature");
        expect(runDiffBase("main"), "没分叉时算出来的不是 HEAD").toBe(head());
    });

    test("分支已分叉 → 是真的分叉点，既不是 HEAD 也不是基线顶端", () => {
        // **两边都要往前走**。只推进 feature 的话,分叉点恰好等于 main 的顶端,
        // 于是"算的是分叉点"和"算的是基线顶端"取到同一个值 —— 一个把 merge-base
        // 换成 `git rev-parse <base>` 的错误实现在那种夹具里完全看不出来。
        git(repo, "checkout", "-q", "-b", "feature");
        const forkPoint = head();
        writeFileSync(join(repo, "mine.txt"), "mine\n");
        git(repo, "add", "."); git(repo, "commit", "-qm", "my work");

        // main 也往前走一步,并同步远端跟踪引用。
        git(repo, "checkout", "-q", "main");
        writeFileSync(join(repo, "base.txt"), "v2\n");
        git(repo, "add", "."); git(repo, "commit", "-qm", "base v2");
        git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
        const baseTip = head();
        git(repo, "checkout", "-q", "feature");

        expect(baseTip, "夹具没造出「基线顶端 ≠ 分叉点」").not.toBe(forkPoint);
        const out = runDiffBase("main");
        expect(out, "分叉后算出来的不是分叉点").toBe(forkPoint);
        expect(out, "算成了基线顶端 —— 那样 diff 会漏掉基线上的新提交").not.toBe(baseTip);
        expect(out, "算成了 HEAD —— 那会被当成「没分叉」").not.toBe(head());
    });

    test("★ 两段毫无共同祖先的历史 → 也要判成「未知」", () => {
        // 引用都在、命令也跑得通,但两条历史没有共同祖先 —— merge-base 退出非零、
        // 不输出任何东西。这一种此前从没被造出来过:所有"未知"用例走的都是
        // "分支不存在"那条路。把 merge-base 换成 `git rev-parse <base>` 的实现
        // 在"分支不存在"时照样失败,但在这里会吐出一个 SHA —— 被当成真基线,
        // 于是整条历史被当成"分支 diff",进度判断全错。
        git(repo, "checkout", "-q", "--orphan", "unrelated");
        writeFileSync(join(repo, "other.txt"), "other\n");
        git(repo, "add", "."); git(repo, "commit", "-qm", "unrelated root");
        const probe = Bun.spawnSync(["git", "merge-base", "main", "HEAD"],
            {cwd: repo, stdout: "ignore", stderr: "ignore"});
        expect(probe.exitCode, "夹具没造出「无共同祖先」的状态,这条白测").not.toBe(0);
        expect(runDiffBase("main"), "无共同祖先时没有判成未知").toBe("");
    });

    test("★ 空串与「没分叉」在同一个仓库里真的取到不同值", () => {
        // 直接钉住"分得开"这件事本身:两种情形若吐出同一个值,散文那三条分支
        // 就无从执行,而不会有任何报错。
        git(repo, "checkout", "-q", "-b", "feature");
        const unknown = runDiffBase("no-such-branch-anywhere");
        const notDiverged = runDiffBase("main");
        expect(unknown).toBe("");
        expect(notDiverged).not.toBe("");
        expect(unknown, "两种情形取到同一个值,三分支判断失效").not.toBe(notDiverged);
    });
});

describe("散文把三种结果都交代了，且不许混", () => {
    test("明写不许把前两种混起来", () => {
        expect(section22(), "「不许混」这条没了").toMatch(/do NOT conflate the first two/);
    });

    test("★ 空串被明确定义为「未知」，不是「什么都没建」", () => {
        // 这一句是整条判断的地基。没有它,空串最自然的读法就是"没有 diff = 没做过",
        // 于是已完成的实现被从头再做一遍。
        const s = section22();
        expect(s, "没把空串定义成未知").toMatch(/\*\*UNKNOWN, not empty\*\*/);
        expect(s, "没说清它不是「没建过」的证据").toMatch(/NOT evidence that nothing was built/);
    });

    test("★ 明令禁止因为 diff 空了就重做", () => {
        // 直接钉后果那一句。上面两条讲定义,这条讲动作 —— 定义还在而动作那句没了,
        // 模型照样会重做。
        expect(section22(), "「不许因为 diff 空就重做」这条没了")
            .toMatch(/Never restart a scenario just because the diff came\s+back\s+empty/);
    });

    test("算不出基线时的退路写清了：只看盘上的测试", () => {
        // 不给退路的话,模型面对"未知"只能瞎猜,多半退回重做。
        const s = section22();
        expect(s, "没给出降级判断的依据").toMatch(/judging from the tests on disk only/);
        expect(s, "没提示用户这次是降级判断").toMatch(/diff base unresolvable/);
    });

    test("第二种情形的动作是「看未提交的改动」，不是重做", () => {
        expect(section22(), "没分叉时的动作没写清")
            .toMatch(/read `git diff HEAD` and the tests, and start from the first uncovered unit/);
    });
});

describe("两处 DIFF_BASE 写法必须一致", () => {
    test("skill 里出现的每一处都带双重回退与空串兜底", () => {
        // `:558` 与 `:893` 两处,形状必须一致。
        //
        // **`|| echo ""` 的真实作用是兜住退出码,不是兜住变量值** —— 实测:去掉它之后
        // DIFF_BASE 仍然是"已设置的空串"(不是未定义),`[ -z "$DIFF_BASE" ]` 那道检查
        // 照样会命中,而 `git diff ""` 会以 rc=128 `fatal: ambiguous argument ''` 中止,
        // 并不会跟"没分叉"静默撞车。真正变的是**这一行赋值本身的退出码**:
        // 从 0 变成 128,任何 `&&` 串起来的调用方或 `set -e` 环境都会当场断在这里。
        const all = [...skill().matchAll(/DIFF_BASE=\$\(git merge-base[^\n`]*/g)].map((m) => m[0]);
        expect(all.length, `只找到 ${all.length} 处 DIFF_BASE 赋值,少于预期`).toBeGreaterThanOrEqual(2);
        for (const line of all) {
            expect(line, `这一处没有本地回退: ${line}`).toMatch(/\|\|\s*git merge-base <base> HEAD/);
            expect(line, `这一处没有空串兜底: ${line}`).toMatch(/\|\|\s*echo ""/);
        }
    });
});

describe("覆盖表：判断结果要留痕，不许只在脑子里过一遍", () => {
    test("每个场景都要有一行，不许省", () => {
        // 允许挑着写的话,没被列出来的场景就是静默未判断 —— 与没做这一步等价。
        // 这张表也是 /review 的 `cases` 字段的上游(见 skills/review/SKILL.md 第 4 步)。
        expect(section22(), "没要求逐条留行").toMatch(/Every scenario or logical unit MUST have a row\. Omit nothing/);
    });

    test("表里要有「凭什么这么判」那一列", () => {
        // 只写 covered/uncovered 而不写依据,后面没人能复核。
        const s = section22();
        expect(s, "表里没有测试位置那一列").toMatch(/Test file:line/);
        expect(s, "表里没有证据那一列").toMatch(/Evidence/);
        expect(s, "表里没有信心那一列").toMatch(/Confidence/);
    });

    test("★ 拿不准时算「没覆盖」，不是算「覆盖了」", () => {
        // 倒向哪一边决定了失效方向:算覆盖 = 漏做;算没覆盖 = 多做一点。
        // 后者是安全的那一侧。
        const s = section22();
        expect(s, "没写清拿不准时倒向哪边")
            .toMatch(/treat the scenario as uncovered unless the user\s*confirms otherwise/);
        // 只钉结论不够:把触发条件改成"完全没有测试时"照样过,而"信心低"这条
        // 正好被删掉 —— 一行标着 `covered | low` 从此不再触发重建。
        expect(s, "没钉住触发条件 —— 只剩结论的话「信心低」可以被悄悄删掉")
            .toMatch(/When evidence is\s*partial or confidence is low/);
    });

    test("★ 明说这是模型的判断，不是机械证明", () => {
        // 不写这句的话,这张表会被下游当成硬证据 —— 而它本质是 LLM 读代码得出的结论。
        expect(section22(), "没说清这是模型判断").toMatch(/LLM coverage judgments, not mechanical proof/);
    });

    test("三种结果都要报给用户，不许静默跳过", () => {
        const s = section22();
        expect(s, "没要求报给用户").toMatch(/Present the finding to the user — never silently skip/);
        expect(s, "全做完那条没写清").toMatch(/already\s*implemented; nothing to build/);
        expect(s, "做了一半那条没要求确认").toMatch(/resume from the first\s*unfinished one\?/);
    });
});

describe("★ 2.2 里不许出现没登记过的例外", () => {
    /**
     * 每条规矩单独查"后面有没有例外"这种做法，在 `/plan` 那一轮被双声逐条证伪：
     * 窗口太短、起点错、或者规矩本身就在段落末尾。换成白名单 —— 这一节里出现的
     * 例外词必须是登记过的那一处，例外写在哪儿都躲不掉。
     *
     * `except` 后面**不能加 `\b`**：`\bexcept\b` 匹配不到 `Exception:`（词界撞在
     * `t` 与 `i` 之间不成立），而那恰恰是写规范时最顺手的那个词。
     */
    const CARVE_OUT_RE =
        /\b(?:unless|except(?:ion)?s?|other than|but if|does not apply|skips? (?:it|this|the)|no need to|optional(?:ly)?|not required)\b/gi;

    /** 这一节里允许出现的例外，逐条登记。 */
    const ALLOWED: readonly string[] = [
        // 拿不准时倒向"没覆盖"，用户确认了才算覆盖 —— 这是判据本身的一部分，
        // 不是给某条规矩开的口子。
        "treat the scenario as uncovered unless the user",
    ];

    test("这一节里的例外只有登记过的那一处", () => {
        // 最要防的是给"不许因为空就重做"挂例外，比如
        // "…came back empty here — unless no tests exist on disk, in which case rebuild"。
        // 那句话原文一字未动，逐条查规矩后面的做法完全看不见它。
        const body = section22();
        const found: string[] = [];
        for (const m of body.matchAll(CARVE_OUT_RE)) {
            const ctx = body.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60);
            if (!ALLOWED.some((a) => ctx.includes(a))) {
                found.push(ctx.replace(/\s+/g, " ").trim());
            }
        }
        expect(found, `2.2 里出现了没登记过的例外:\n  ${found.join("\n  ")}`).toEqual([]);
    });

    test("白名单里没有失效条目", () => {
        // 留着死条目的话，白名单会越放越宽。
        for (const a of ALLOWED) {
            expect(section22(), `白名单里这条已经不在散文里了，该清掉: ${a}`).toContain(a);
        }
    });
});
