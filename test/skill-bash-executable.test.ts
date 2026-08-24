/**
 * @fileoverview 六个阶段散文里的每一段 bash，**语法必须成立**；不含占位符的还要真跑。
 *
 * ## 为什么需要它
 *
 * 技能文档里的 bash 是给模型照着执行的。写错了语法不会有人发现 —— 没有编译期，
 * 没有 lint，模型看到什么跑什么。本轮实测：`plan/autoplan/plan-case/implement/
 * review/ship` 六个技能共 80 段 bash，其中 30 段不含占位符，语法全对、执行零缺陷。
 * 这一份把那次实测固化，防的是以后**新写的**那一段有语法错。
 *
 * ## 为什么要分「查语法」和「真跑」两层
 *
 * 大部分块含占位符（`<branch-name>`、`{new}`、`TYPE`），需要人或模型填值才完整，
 * 直接跑必然失败 —— 那是设计如此，不是缺陷。所以：
 *   - **含占位符** → 跳过（不能据此下结论）
 *   - **不含占位符** → `bash -n` 查语法，再在隔离环境里真跑
 *
 * 占位符的形状是实测出来的：第一版只认 `<[a-z_]+>`，漏了带连字符的
 * `<branch-name>`，于是把两段正常的块报成"语法错误"。判据自己先错过一次。
 *
 * ## 隔离
 *
 * `bin/parax-slug.ts` 的数据根靠 `homedir()`，不隔离会写坏操作者真实的 `~/.parax/`。
 * 每次都用临时 HOME + 临时 git 仓库。
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {addTodo} from "../lib/todos-artifact.ts";

const ROOT = join(import.meta.dir, "..");
const PHASES = ["plan", "autoplan", "plan-case", "implement", "review", "ship"] as const;

/**
 * 要人/模型填值的记号。
 *
 * 尖括号里允许连字符与撇号（`<branch-name>`、`<that skip's file>`）—— 只认
 * `[a-z_]` 会把它们当成完整命令，跑出假的"语法错误"（第一版就是这么错的）。
 * 末尾那几个是散文里裸写的大写占位（`--type TYPE`）。
 */
const PLACEHOLDER = /<[^>\s][^>]*>|\{[a-z_]+\}|\$\{[A-Z][A-Z0-9_]*:\?[^}]*\}|\$(?:TODO_INPUT|PLAN_FILE)\b|\b(?:TYPE|KEY|COVERAGE_PCT|NEW_VERSION)\b/;

/** 一个技能里的全部 bash 块。 */
function bashBlocks(skill: string): string[] {
    const t = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
    return [...t.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]!);
}

let home = "";
let repo = UNINITIALIZED_DIR;

beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "parax-bash-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-bash-repo-"));
    const env = {...process.env, HOME: home, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"};
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], {cwd: repo, env});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "init"], {cwd: repo, env});
    addTodo(join(repo, "TODOS.md"), {
        component: "Tests",
        title: "Exercise generated command prerequisites",
        what: "Provide one canonical item while generic Bash blocks run.",
        why: "The generated read command requires a canonical backlog fixture.",
        context: "Free generated-prose command execution.",
        effort: "S",
        priority: "P3",
        sourceKey: "test:skill-bash-executable",
    });
});

afterAll(() => {
    for (const d of [home, repo]) { rmSync(d, {recursive: true, force: true}); }
});

describe("★ 散文里的 bash 语法必须成立", () => {
    for (const skill of PHASES) {
        test(`${skill}: 每一段 bash 都通过 bash -n`, () => {
            const blocks = bashBlocks(skill);
            expect(blocks.length, `${skill} 一段 bash 都没有 —— 抽取正则失效了?`)
                .toBeGreaterThan(0);
            const broken: string[] = [];
            for (const [i, b] of blocks.entries()) {
                if (PLACEHOLDER.test(b)) { continue; }   // 要填值的，跳过
                const r = Bun.spawnSync(["bash", "-n", "-c", b], {stdout: "pipe", stderr: "pipe"});
                if (r.exitCode !== 0) {
                    broken.push(`第${i}块: ${new TextDecoder().decode(r.stderr).split("\n")[0]}`);
                }
            }
            expect(broken, `${skill} 里有语法错的 bash —— 模型会照着跑:\n  ${broken.join("\n  ")}`)
                .toEqual([]);
        });
    }

    test("★ 判据没有空转：真有一批块被查到了", () => {
        // 占位符正则若写得太宽（比如误吞掉所有 `$VAR`），全部块都会被跳过，
        // 上面六条就成了六个空循环 —— 全绿，什么也没证明。
        let checked = 0;
        for (const skill of PHASES) {
            checked += bashBlocks(skill).filter((b) => !PLACEHOLDER.test(b)).length;
        }
        expect(checked, "一段都没查到 —— 占位符正则把所有块都跳过了").toBeGreaterThanOrEqual(20);
    });
});

describe("★ 不含占位符的 bash 要真跑得起来", () => {
    /**
     * 只查语法查不出"语法对、跑起来啥也没干"。本轮之前就栽过两次：
     * `$SLUG` 跨不了 bash 块导致路径塌成 `projects//x.json`、
     * 升级检查把别人的同名包当成新版。两个都是比字符串永远查不出来的。
     */
    test("★ 六个阶段的可跑块，执行不报错", () => {
        const env = {...process.env, HOME: home, PARAX_ROOT: ROOT,
            GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
            GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"};
        // `ship` 有一段是**探测**发布流水线配置（`ls .github/workflows | grep …`），
        // 临时仓库里没有那个目录，grep 找不到就退出 1/2 —— 那是正常结果，不是缺陷。
        const PROBE = /\.github\/workflows|\.gitlab-ci\.yml/;
        const failed: string[] = [];
        let ran = 0;
        for (const skill of PHASES) {
            for (const [i, b] of bashBlocks(skill).entries()) {
                if (PLACEHOLDER.test(b) || PROBE.test(b)) { continue; }
                ran++;
                const r = Bun.spawnSync(["bash", "-c", b], {
                    cwd: repo, env, stdout: "pipe", stderr: "pipe", timeout: 90_000,
                });
                if (r.exitCode !== 0) {
                    const err = new TextDecoder().decode(r.stderr) ||
                        new TextDecoder().decode(r.stdout);
                    const firstLine = err.split("\n")[0] ?? "";
                    failed.push(`[${skill}] 第${i}块 exit=${r.exitCode}: ${firstLine.slice(0, 90)}`);
                }
            }
        }
        expect(ran, "一段都没跑 —— 这条成了空转").toBeGreaterThanOrEqual(20);
        expect(failed, `有 bash 块跑不起来:\n  ${failed.join("\n  ")}`).toEqual([]);
    }, 180_000);
});
