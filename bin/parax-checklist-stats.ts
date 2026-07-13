#!/usr/bin/env bun
/**
 * @fileoverview 清单命中率统计。
 *
 * 评审派清单子代理之前先问一句:哪几份清单常年空手而归?本命令扫本项目**所有分支**的
 * 评审台账(不只当前分支——单个分支跑不了几轮,凑不出有统计意义的样本),把每条评审
 * 记录里的 checklists 对象累加起来:这份清单一共派出去过几次、一共查出过几条问题。
 *
 * 两个标签驱动下游的淘汰决策:
 * - NEVER_GATE(security / data-migration)——保险性质的清单,再怎么常年空手也照跑。
 *   它们防的是低概率高代价的事,"最近没查到"恰恰是它该继续跑的理由。
 * - GATE_CANDIDATE(派出去 10 次以上、一条都没查到)——可以停了。
 *
 * 判定是脚本算的、不是让 LLM 心算的:淘汰一份清单意味着它从此不再跑,这种有后果的
 * 决策不能每次跑出不一样的结果。
 *
 * 用法: bun parax-checklist-stats.ts [slug]
 *   不传 slug 时按当前 git remote / 目录名自行推导,和其它 bin 同一套算法。
 *
 * 消费方: review 的清单选择步(自适应淘汰段)读本命令的输出,给条件清单打标签。
 * 数据来自 review 落盘时写进台账的 checklists 对象——写方是评审自己,没有独立的统计文件。
 */
import {readdirSync, existsSync} from "node:fs";
import {homedir} from "node:os";
import {readJsonl} from "../lib/jsonl-store.ts";
import {slugify, projectDir} from "./parax-slug.ts";

/** 保险清单:永不淘汰。低概率高代价,"最近没查到"不是停跑的理由。 */
const NEVER_GATE = new Set(["security", "data-migration"]);

/** 淘汰门槛:派出去这么多次还一条没查到,才够格被停。 */
const GATE_MIN_DISPATCHES = 10;

interface ChecklistTally {
    dispatched: number;
    findings: number;
}

/** 台账里一条评审记录的 checklists 对象的单项。 */
interface ChecklistEntry {
    dispatched?: boolean;
    findings?: number;
}

/**
 * 推导项目代号。传了就用传的,但**一律过一遍 slugify**——代号会拼进目录路径,
 * 原样信任外部传入的字符串就等于让 `../` 逃出项目桶。没传就按 git remote 推,
 * 推不出用当前目录兜底,和 parax-slug.ts 同一套算法,写方读方永远算出同一个路径。
 */
function resolveSlug(argv: string[]): string {
    const passed = argv[2];
    if (passed) {
        return slugify(passed);
    }
    const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], {
        stdout: "pipe",
        stderr: "pipe",
    });
    const url = remote.stdout?.toString().trim() || "";
    return slugify(url || process.cwd());
}

/** 把 ~ 展开成主目录。jsonl-store 内部也做这件事,这里读目录需要真实路径。 */
function expandHome(path: string): string {
    return path.startsWith("~") ? path.replace("~", homedir()) : path;
}

/**
 * 扫一个项目目录下所有分支的评审台账,把每份清单的派发次数和发现数累加起来。
 * @returns [各清单累计, 含 checklists 对象的评审记录总数]
 */
function tallyChecklists(dir: string): [Map<string, ChecklistTally>, number] {
    const tally = new Map<string, ChecklistTally>();
    let reviewsAnalyzed = 0;

    if (!existsSync(dir)) {
        return [tally, 0];
    }

    const ledgers = readdirSync(dir).filter((f) => f.endsWith("-reviews.jsonl"));
    for (const file of ledgers) {
        for (const raw of readJsonl(`${dir}/${file}`)) {
            // 台账是历年追加的,难免混进坏行(null、数组、别的 skill 写的记录)。
            // 一行读不动就跳过这一行,不是整份统计崩掉——统计是尽力而为的信号,
            // 不该因为一条脏数据就让整个评审跑不下去。
            if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
                continue;
            }
            const checklists = (raw as {checklists?: unknown}).checklists;
            if (typeof checklists !== "object" || checklists === null || Array.isArray(checklists)) {
                continue;
            }
            reviewsAnalyzed++;
            for (const [name, rawInfo] of Object.entries(checklists)) {
                if (typeof rawInfo !== "object" || rawInfo === null || Array.isArray(rawInfo)) {
                    continue;
                }
                const info = rawInfo as ChecklistEntry;
                // dispatched 必须严格是布尔真。字符串 "false" 在 JS 里是真值——
                // 台账被写坏时不能让一条 {dispatched:"false"} 冒充成一次真派发,
                // 那会把命中率算低、把好清单误淘汰掉。
                if (info.dispatched !== true) {
                    continue;
                }
                const cur = tally.get(name) ?? {dispatched: 0, findings: 0};
                cur.dispatched++;
                // 发现数必须是有限非负数:NaN / Infinity / 负数都当 0,不让脏数据污染分子。
                const found = info.findings;
                const safe = typeof found === "number" && Number.isFinite(found) && found > 0 ? found : 0;
                cur.findings += safe;
                tally.set(name, cur);
            }
        }
    }
    return [tally, reviewsAnalyzed];
}

function main(): void {
    const slug = resolveSlug(process.argv);
    const dir = expandHome(projectDir(slug));
    const [tally, reviewsAnalyzed] = tallyChecklists(dir);

    process.stdout.write(`CHECKLIST_STATS: ${reviewsAnalyzed} reviews analyzed\n`);

    for (const name of [...tally.keys()].sort()) {
        const s = tally.get(name)!;
        const pct = s.dispatched > 0 ? Math.round((100 * s.findings) / s.dispatched) : 0;
        let tag = "";
        if (NEVER_GATE.has(name)) {
            tag = " [NEVER_GATE]";
        } else if (s.dispatched >= GATE_MIN_DISPATCHES && s.findings === 0) {
            tag = " [GATE_CANDIDATE]";
        }
        process.stdout.write(
            `${name}: ${s.dispatched}/${reviewsAnalyzed} dispatched, ${s.findings} findings (${pct}%)${tag}\n`,
        );
    }
}

if (import.meta.main) {
    main();
}
