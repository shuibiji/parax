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
import {cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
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
    /** 用例 finally 调用；只删除本函数创建的随机临时根。 */
    cleanup(): void;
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
    /** 被测流程显式会 Read 的其他 skill；只复制这些，不把整个插件塞进样例。 */
    extraSkills?: string[];
    /** 流程会执行的仓库运行时资产，如 bin、lib；按需显式复制。 */
    runtimePaths?: string[];
    /** 相对路径 → 文件内容 */
    fixtures?: Record<string, string>;
    tmpPrefix?: string;
}): SkillFixture {
    const root = mkdtempSync(join(tmpdir(), opts.tmpPrefix ?? `parax-e2e-${opts.skillName}-`));

    const copySkill = (name: string): string => {
        const srcSkill = join(opts.repoRoot, "skills", name, "SKILL.md");
        if (!existsSync(srcSkill)) {
            throw new Error(`样例造不出来:${srcSkill} 不在盘上(先跑 bun run build)`);
        }
        const dstSkillDir = join(root, "skills", name);
        cpSync(join(opts.repoRoot, "skills", name), dstSkillDir, {recursive: true});
        return dstSkillDir;
    };

    const dstSkillDir = copySkill(opts.skillName);
    for (const extra of new Set(opts.extraSkills ?? [])) {
        if (extra !== opts.skillName) { copySkill(extra); }
    }
    const sectionsDir = existsSync(join(dstSkillDir, "sections")) ? join(dstSkillDir, "sections") : null;
    for (const rel of new Set(opts.runtimePaths ?? [])) {
        const source = join(opts.repoRoot, rel);
        if (!existsSync(source)) { throw new Error(`样例运行时资产不存在:${source}`); }
        cpSync(source, join(root, rel), {recursive: true});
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

    return {
        root,
        skillPath: join(dstSkillDir, "SKILL.md"),
        sectionsDir,
        cleanup: () => rmSync(root, {recursive: true, force: true}),
    };
}

export type EvalsTier = "gate" | "periodic";

/**
 * 真跑用例的统一开关。没有 PARAX_EVALS 时默认跳过；指定 tier 时只跑该档，
 * PARAX_EVALS_ALL=1 则两档都跑。分档依据是首航实测后的耗时/外部依赖，不是名字猜测。
 */
export function evalsEnabled(tier?: EvalsTier): boolean {
    if (!process.env["PARAX_EVALS"]) { return false; }
    if (!tier || process.env["PARAX_EVALS_ALL"] === "1") { return true; }
    const selected = process.env["PARAX_EVALS_TIER"];
    return selected ? selected === tier : tier === "gate";
}

/** 跑真代理用哪个模型。可用 PARAX_EVALS_MODEL 覆盖。 */
export function evalsModel(): string {
    return process.env["PARAX_EVALS_MODEL"] ?? "claude-sonnet-5";
}
