/**
 * @fileoverview 六个阶段之间的**交接**：上一段写出来的，下一段找不找得到、找不找得对。
 *
 * ## 为什么单独立一份
 *
 * `plan → autoplan → plan-case → implement → review → ship` 每一段都单独验过，
 * 但「上一段的产物喂给下一段」这条链**从没走通过**。它们之间不靠函数调用，
 * 全靠文件交接：计划文件、用例文件、账本记录，落在 `~/.parax/projects/<slug>/`。
 * 所以链路的判据就是：**按上一段的写法造出产物，跑下一段真正用来找它的那段命令**。
 *
 * 不需要起付费代理 —— 交接靠的是文件名和定位逻辑，两者都能在临时仓库里当场跑。
 *
 * ## 隔离
 *
 * `bin/parax-slug.ts` 的数据根靠 `homedir()`，不隔离会写坏操作者真实的 `~/.parax/`
 * （旧账里犯过一次，且无法恢复）。所以每条用例都用临时 HOME + 临时 git 仓库。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const LOCATE = join(ROOT, "bin", "parax-plan-locate.ts");
const SLUG_BIN = join(ROOT, "bin", "parax-slug.ts");

let home = "";
let repo = "";
let projectDir = "";

/** 在临时仓库里跑 git。 */
function git(...args: string[]): void {
    const r = Bun.spawnSync(["git", ...args], {
        cwd: repo,
        env: {...process.env, HOME: home, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
    });
    if (r.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} 失败: ${new TextDecoder().decode(r.stderr)}`);
    }
}

/** 跑一段 bash（HOME 隔离、cwd 在临时仓库）。 */
function sh(script: string): string {
    const r = Bun.spawnSync(["bash", "-c", script], {
        cwd: repo,
        env: {...process.env, HOME: home},
        stdout: "pipe", stderr: "pipe",
    });
    return new TextDecoder().decode(r.stdout).trim();
}

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-chain-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-chain-repo-"));
    git("init", "-q", "-b", "b");
    git("commit", "-q", "--allow-empty", "-m", "init");
    const slug = new TextDecoder().decode(
        Bun.spawnSync([process.execPath, SLUG_BIN, repo], {env: {...process.env, HOME: home}}).stdout,
    ).trim();
    expect(slug.length, "slug 算不出来 —— 后面全部无效").toBeGreaterThan(0);
    projectDir = join(home, ".parax", "projects", slug);
    mkdirSync(projectDir, {recursive: true});
});

afterEach(() => {
    for (const d of [home, repo]) { rmSync(d, {recursive: true, force: true}); }
});

describe("★ 计划交接：别的分支的计划不许被当成本分支的", () => {
    /**
     * 计划文件名是 `{user}-{branch_safe}-plan-{日期}-{时间}.md`，用户名和分支键之间
     * 没有不可混淆的分隔符。站在分支 `b` 上，`*-b-plan-*.md` 会把分支 `a-b` 的计划
     * 一起捞进来（`bin/parax-plan-locate.ts:6-14` 把这个歧义写得很清楚）。
     *
     * 这不是理论问题：`/review` 是发布前最后一道，拿错计划就等于**用另一个分支的
     * 验收标准审这个分支的代码**，而且一声不吭。
     */
    function makeSiblingPlan(): string {
        git("branch", "a-b");
        const p = join(projectDir, "wujq-a-b-plan-20260804-120000.md");
        writeFileSync(p, "# a-b 分支的计划\n");
        return p;
    }

    test("★ 裸 glob 确实会捞到兄弟分支的计划（这是被守卫的那个事实）", () => {
        const sibling = makeSiblingPlan();
        const got = sh(`ls -t ${projectDir}/*-b-plan-*.md 2>/dev/null | head -1`);
        expect(got, "如果这条不再成立，说明命名规则变了，下面几条要重写").toBe(sibling);
    });

    test("★ 定位命令认得出歧义，并且拒绝替人挑", () => {
        makeSiblingPlan();
        const out = sh(`bun ${LOCATE} --dir ${projectDir} --branch b`);
        expect(out, "定位命令把兄弟分支的计划当成了本分支的").toContain("AMBIGUOUS:");
        expect(out, "没说清跟谁撞了 —— 人无法判断").toContain("a-b");
        expect(out, "歧义的东西不许出现在 PLAN: 里").not.toContain("PLAN:");
    });

    test("★ 本分支自己的计划要能被认出来", () => {
        // 反向对照：没有歧义时必须正常返回，否则上一条的「拒绝」就成了「什么都找不到」。
        const mine = join(projectDir, "wujq-b-plan-20260804-130000.md");
        writeFileSync(mine, "# b 分支的计划\n");
        const out = sh(`bun ${LOCATE} --dir ${projectDir} --branch b`);
        expect(out, "本分支的计划没被认出来").toContain(`PLAN: ${mine}`);
        expect(out).not.toContain("AMBIGUOUS:");
    });

    test("★ /review 的计划发现必须走定位命令，不许用 ls | head -1", () => {
        // 上面三条证明了歧义真实存在、且定位命令能挡住它。
        // 这一条守的是 **/review 真的用了它** —— 它是发布前最后一道。
        //
        // **不能只查「全文里有没有这个串」**：那段 bash 的注释里就写着
        // `parax-plan-locate.ts`（在解释为什么不能用 glob），所以有人把可执行那行
        // 换回裸 glob、注释原样留着，整文件仍然含这个串 —— 判据当场失效。
        // 所以钉的是**非注释的那一行命令**，外加禁掉旧写法。
        // **模板和产物都要查。** 只查产物的话，改了模板不重建就抓不到；
        // 只查模板的话，产物漂了也抓不到。两份都必须自己成立。
        for (const rel of ["skills/review/SKILL.md.tmpl", "skills/review/SKILL.md"]) {
            const t = readFileSync(join(ROOT, rel), "utf8");

            // **锚到「找计划」那一段 bash 块本身**，不是全文。命令被挪进别的代码块、
            // 或写成普通散文，都不该算数 —— 只有那一步真去调它才算。
            const step = t.indexOf("Locate the plan");
            expect(step, `${rel}: 找不到「Locate the plan」那一步 —— 小节改名了，这条要重写`)
                .toBeGreaterThan(0);
            const open = t.indexOf("```bash", step);
            const close = t.indexOf("```", open + 7);
            expect(open, `${rel}: 那一步后面没有 bash 块`).toBeGreaterThan(step);
            const fence = t.slice(open + 7, close);

            const runnable = fence.split("\n").map((l) => l.trim())
                .filter((l) => l.length > 0 && !l.startsWith("#"));
            expect(runnable, `${rel}: 找计划那一步没有真去调 bin/parax-plan-locate.ts —— ` +
                "写在注释里或别处不算，站在 b 上会静默拿到 a-b 的计划当验收标准")
                .toEqual(["bun ${CLAUDE_PLUGIN_ROOT}/bin/parax-plan-locate.ts"]);
            // 只看**可执行行**：块里的注释正是在解释「为什么不能用 `*-<key>-plan-*.md`」，
            // 拿整块去匹配会把那句解释本身判成违规。
            expect(runnable.join("\n"),
                `${rel}: 找计划那一步又出现了裸 glob —— 它捞得到兄弟分支的计划`)
                .not.toMatch(/plan-\*\.md/);

            // AMBIGUOUS 的处置必须**紧跟这一步**，写在文件别处等于模型读到这一步时
            // 看不到它。窗口 1200 字是照实测取的：两份文件里都是 829 字
            // （中间隔着「用户指名的计划读不了要停」和 0/1/2+ 三档），留约 45% 余量。
            const after = t.slice(close, close + 1200);
            expect(after, `${rel}: 找计划那一步之后没有交代 AMBIGUOUS 怎么办，模型会自己挑一个`)
                .toMatch(/AMBIGUOUS[\s\S]{0,160}STOP/);
        }
    });
});
