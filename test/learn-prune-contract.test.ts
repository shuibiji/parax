/**
 * @fileoverview /learn prune 删条目时，被取代的旧行会不会复活。
 *
 * ## 会复活，而且用户看不见
 *
 * 经验库是**只追加**的：同一个 `type` + `key` 写多次，后写的取代先写的。搜索时
 * `loadLearnings`（`bin/parax-learning.ts:187-192`）把每个 `type::key` 折叠成最新那条，
 * 所以用户在 prune 界面里**只看得到最新那一行**。
 *
 * 他选"删掉"，若实现只删他看到的那一行，被它取代的旧行就重新成为最新——
 * **下次搜索冒出一条他从没见过、也从没同意保留的经验**。而且不报错。
 *
 * 隔离环境实测（真跑 `parax-learning.ts search`）：
 *
 *   两条同 key（OLD/NEW）  → 搜索显示 ['NEW say B']
 *   只删 NEW               → 搜索显示 ['OLD say A']   ← 复活
 *
 * ## 上游同一处是"只删匹配那一行"
 *
 * `~/.cache/parax-gstack-ref/learn/SKILL.md` 的 Prune 原话：
 * "For removals, read the learnings.jsonl file and **remove the matching line**"。
 * 单数、没有同 key 的概念。parax 已经改成 "remove EVERY line whose `type` + `key`
 * matches"，并写明了理由，**但没有测试守它** —— 谁哪天觉得那句啰嗦而简化回去，
 * 没有任何东西会红。所以这条不是对齐上游，是守住 parax 多做的那一步。
 *
 * ## 判据落在行为上
 *
 * 不比散文里的措辞（改个说法就假红）。而是**照两种删法各跑一遍真实读取逻辑**，
 * 看复活不复活；散文那条只作为"规则还在"的辅助判据。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
let home = "";
let dir = "";

/** 用 CLI 自己算的 slug —— 传路径算出来的是另一个桶，夹具会放错地方。 */
function slugFor(h: string): string {
    const p = Bun.spawnSync(["bun", "bin/parax-slug.ts"], {
        cwd: ROOT, env: {...process.env, HOME: h}, stdout: "pipe", stderr: "ignore",
    });
    return new TextDecoder().decode(p.stdout).trim();
}

const rec = (key: string, insight: string, ts: string): string =>
    JSON.stringify({type: "tool", key, insight, confidence: 8, source: "user-stated", ts});

function write(lines: readonly string[]): void {
    writeFileSync(join(dir, "learnings.jsonl"), `${lines.join("\n")}\n`);
}

/** 真跑检索，返回它显示给用户的 insight 列表。 */
function visible(): string[] {
    const p = Bun.spawnSync(["bun", "bin/parax-learning.ts", "search"], {
        cwd: ROOT, env: {...process.env, HOME: home}, stdout: "pipe", stderr: "ignore",
    });
    expect(p.exitCode, "检索本身挂了,下面的结论作废").toBe(0);
    return (JSON.parse(new TextDecoder().decode(p.stdout)) as Array<{insight: string}>)
        .map((r) => r.insight);
}

const read = (): string[] => readFileSync(join(dir, "learnings.jsonl"), "utf8")
    .split("\n").filter((l) => l.trim() !== "");

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-prune-home-"));
    dir = join(home, ".parax", "projects", slugFor(home));
    mkdirSync(dir, {recursive: true});
});
afterEach(() => { rmSync(home, {recursive: true, force: true}); });

describe("删掉看到的那条之后，旧行不许复活", () => {
    beforeEach(() => {
        write([
            rec("dup", "OLD say A", "2026-01-01"),
            rec("dup", "NEW say B", "2026-06-01"),
        ]);
    });

    test("前提：用户在界面上只看得到最新那条", () => {
        // 这是整条判据的地基。看得到两条的话，"删掉一条另一条冒出来"就不算意外。
        expect(visible(), "折叠没生效,后面的复活验不出来").toEqual(["NEW say B"]);
    });

    test("★ 只删看到的那一行 → 旧行复活（这是上游的写法）", () => {
        write(read().filter((l) => !l.includes("NEW say B")));
        expect(visible(), "只删一行竟然没复活 —— 折叠逻辑变了,这份测试的前提要重写")
            .toEqual(["OLD say A"]);
    });

    test("按散文说的删掉所有同 type+key 的行 → 真的没了", () => {
        const gone = read().filter((l) => {
            const e = JSON.parse(l) as {type: string; key: string};
            return !(e.type === "tool" && e.key === "dup");
        });
        write(gone);
        expect(visible(), "按规则删完还有残留").toEqual([]);
    });

    test("同 key 三行时也要全删干净", () => {
        write([
            rec("dup", "v1", "2026-01-01"),
            rec("dup", "v2", "2026-03-01"),
            rec("dup", "v3", "2026-06-01"),
        ]);
        expect(visible()).toEqual(["v3"]);
        write(read().filter((l) => !(JSON.parse(l) as {key: string}).key.includes("dup")));
        expect(visible(), "三行里漏删了").toEqual([]);
    });

    test("别的 key 不受影响", () => {
        write([
            rec("dup", "OLD say A", "2026-01-01"),
            rec("dup", "NEW say B", "2026-06-01"),
            rec("other", "keep me", "2026-06-01"),
        ]);
        write(read().filter((l) => (JSON.parse(l) as {key: string}).key !== "dup"));
        expect(visible(), "误删了别的 key").toEqual(["keep me"]);
    });
});

describe("散文里那条规则还在", () => {
    const prose = (): string => {
        const t = readFileSync(join(ROOT, "skills/learn/SKILL.md"), "utf8");
        const from = t.indexOf("## Prune");
        expect(from, "找不到 Prune 那一节").toBeGreaterThan(-1);
        return t.slice(from, t.indexOf("\n## ", from + 5));
    };

    test("明写要删所有同 type+key 的行，不是只删看到的那条", () => {
        // 上游是 "remove the matching line"（单数）。简化回去就会复活旧行。
        // 散文里反引号是原样的（这是产物，不是 TS 源码里的转义形态）。
        expect(prose(), "删除规则被简化成只删一行了")
            .toContain("removes EVERY line with that exact `type` + `key`");
    });

    test("写清了为什么 —— 否则后人会觉得这句啰嗦", () => {
        expect(prose()).toMatch(/revive a superseded older line/);
    });

    test("置信度衰减绝不自动删", () => {
        // 衰减只影响排序与显示。拿它自动删，等于替用户做了他没做的决定。
        expect(prose()).toMatch(/NEVER used to auto-delete/);
    });
});
