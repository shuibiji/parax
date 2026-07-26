/**
 * @fileoverview 给真跑代理造一次性的样例仓库。
 *
 * 关键约束(与 gstack 不同的地方):parax 的 STOP 指针写的是
 * `${CLAUDE_PLUGIN_ROOT}/skills/<技能>/sections/<段>.md` —— 绝对路径。
 * gstack 的指针是相对的 `sections/<段>.md`,所以它把 SKILL.md 拷到临时目录任意位置
 * 都能解析;parax 不行。样例目录因此必须**镜像仓库布局**:
 *
 *     <样例根>/skills/<技能>/SKILL.md
 *     <样例根>/skills/<技能>/sections/*.md
 *     <样例根>/<其余样例文件>
 *
 * 然后把 CLAUDE_PLUGIN_ROOT 指向 <样例根>,指针就落在样例里,碰不到用户的真实安装。
 *
 * 为什么不直接让代理读工作树里的真 skill:那样代理有可能写到仓库里去,
 * 而且拿不到"这次跑用的是哪一版"的确定性。拷贝一份是隔离,也是可重放。
 */
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {spawnSync} from "node:child_process";

export interface SkillFixture {
    /** 样例根,同时是 CLAUDE_PLUGIN_ROOT 与子进程 cwd */
    root: string;
    /** 被测 skill 的 SKILL.md 绝对路径,提示词里钉死它 */
    skillPath: string;
    /** 分段目录绝对路径;该 skill 没分段则为 null */
    sectionsDir: string | null;
}

/**
 * 拷一份 skill(骨架 + 分段)进临时目录,再摆上样例文件,并 git init。
 *
 * git init 是必需的:ship / review 这类流程一上来就跑 git 命令,不是仓库会走到
 * 完全不同的分支上去,测的就不是想测的那条路。
 */
export function setupSkillFixture(opts: {
    repoRoot: string;
    skillName: string;
    /** 相对路径 → 文件内容 */
    fixtures?: Record<string, string>;
    tmpPrefix?: string;
}): SkillFixture {
    const root = mkdtempSync(join(tmpdir(), opts.tmpPrefix ?? `parax-e2e-${opts.skillName}-`));

    const srcSkill = join(opts.repoRoot, "skills", opts.skillName, "SKILL.md");
    if (!existsSync(srcSkill)) {
        throw new Error(`样例造不出来:${srcSkill} 不在盘上(先跑 bun run build)`);
    }
    const dstSkillDir = join(root, "skills", opts.skillName);
    mkdirSync(dstSkillDir, {recursive: true});
    writeFileSync(join(dstSkillDir, "SKILL.md"), readFileSync(srcSkill, "utf8"));

    const srcSections = join(opts.repoRoot, "skills", opts.skillName, "sections");
    let sectionsDir: string | null = null;
    if (existsSync(srcSections)) {
        sectionsDir = join(dstSkillDir, "sections");
        cpSync(srcSections, sectionsDir, {recursive: true});
    }

    for (const [rel, content] of Object.entries(opts.fixtures ?? {})) {
        const p = join(root, rel);
        mkdirSync(dirname(p), {recursive: true});
        writeFileSync(p, content);
    }

    const git = (...args: string[]): void => {
        spawnSync("git", args, {cwd: root, stdio: "pipe", timeout: 10_000});
    };
    git("init", "-b", "main");
    git("config", "user.email", "e2e@parax.test");
    git("config", "user.name", "parax e2e");
    git("add", ".");
    git("commit", "-m", "fixture");

    return {root, skillPath: join(dstSkillDir, "SKILL.md"), sectionsDir};
}

/**
 * 真跑用例的统一开关。
 *
 * 默认**不跑**:这一层要花真钱(实测单轮平凡提示 $0.17-0.27,一次完整 skill 执行更高),
 * 不能挂在普通 `bun test` 上。要跑就显式 `PARAX_EVALS=1`。
 * 分档(gate/periodic)先不做——等量出真实耗时与花费再决定,现在分是拍脑袋。
 */
export function evalsEnabled(): boolean {
    return !!process.env["PARAX_EVALS"];
}

/** 跑真代理用哪个模型。可用 PARAX_EVALS_MODEL 覆盖。 */
export function evalsModel(): string {
    return process.env["PARAX_EVALS_MODEL"] ?? "claude-sonnet-5";
}
