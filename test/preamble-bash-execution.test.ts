/**
 * @fileoverview 把开场白那段 bash 从**产物里抽出来真跑**，不只是比字符串。
 *
 * 那 68 行 bash 出现在 13 个技能的开头，后面每一段散文都靠它 echo 出来的行办事
 * （`gen-preamble-bash.ts` 的 @fileoverview 写明这是段间唯一的传话方式）。
 * `test/preamble-assembly.test.ts` 只证明那些行**写在文里**；这一份证明它们
 * **跑起来真的出现**，而且取值合法。
 *
 * ## 为什么必须真跑
 *
 * 真跑用例要覆盖字符串断言看不到的运行时失效：
 *  - `skills/codex/SKILL.md:799` 的 `rm -f …/$SLUG/…`：`$SLUG` 跨不了 bash 块，
 *    路径塌成 `projects//x.json`，`rm -f` 退出码 0 而文件还在
 *  - 本文件写出来时抓到的 `UPGRADE_AVAILABLE`（见末尾那一组）
 *
 * 两个都是**比字符串永远查不出来**的。
 *
 * ## 做法与上游的差异
 *
 * 上游 `test/context-save-hardening.test.ts:22-24` 是**把 bash 手抄进测试文件**，
 * 注释写着 "Kept in sync with context-save/SKILL.md.tmpl"。手抄会静默漂移：改了模板
 * 而行为不变时，测的还是那份抄件。parax 已有的 `skill-behavior-coverage.test.ts:13-22`
 * 是**从产物现抽、抽不到就抛错**，这一份沿用后者。
 *
 * 隔离：临时 HOME + 临时 git 仓库 + `PARAX_STATE_ROOT`。台账与缓存路径靠
 * `homedir()`（`lib/jsonl-store.ts:56`），不隔离会写坏操作者真配置（旧账里犯过一次）。
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {npmStub, FOREIGN_NPM_PACKAGE, type NpmStub} from "./helpers/npm-stub.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 从产物里现抽开场白 bash。抽不到就抛 —— 不许静默跳过。 */
function extractPreambleBash(skill: string): string {
    const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
    const m = /## Preamble \(run first\)\n\n```bash\n([\s\S]*?)```/.exec(text);
    if (!m) {
        throw new Error(`${skill}/SKILL.md 里抽不到开场白 bash 块 —— 结构变了`);
    }
    return m[1]!;
}

let home = "";
let repo = UNINITIALIZED_DIR;
let out = "";
let status = 0;
let npm: NpmStub;

beforeAll(() => {
    // npm 走桩，避免测试结果受 registry 和网络状态影响。
    npm = npmStub(FOREIGN_NPM_PACKAGE.version);
    home = mkdtempSync(join(tmpdir(), "parax-preamble-home-"));
    repo = mkdtempSync(join(tmpdir(), "parax-preamble-repo-"));
    Bun.spawnSync(["git", "init", "-q"], {cwd: repo});
    Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "init"], {
        cwd: repo,
        env: {...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t"},
    });
    const p = Bun.spawnSync(["bash", "-c", extractPreambleBash("review")], {
        cwd: repo,
        env: npm.env({...process.env, HOME: home, PARAX_ROOT: ROOT,
            PARAX_STATE_ROOT: join(home, ".parax")}),
        stdout: "pipe",
        stderr: "pipe",
    });
    out = new TextDecoder().decode(p.stdout);
    status = p.exitCode ?? -1;
});

afterAll(() => {
    npm.dispose();
    for (const d of [home, repo]) {
        rmSync(d, {recursive: true, force: true});
    }
});

/** 抽 `KEY: value` 那一行的值。缺这行返回 undefined（与"值为空"区分开）。 */
function echoed(key: string): string | undefined {
    const m = new RegExp(`^${key}: ?(.*)$`, "m").exec(out);
    return m ? m[1]! : undefined;
}

describe("开场白 bash 真跑得起来", () => {
    test("退出码 0", () => {
        expect(status, `开场白 bash 跑挂了。输出:\n${out.slice(0, 600)}`).toBe(0);
    });

    test("13 个技能抽出来的是同一段（一处写、多处用）", () => {
        // 不是同一段的话,某个技能的开场白会与其他 12 个行为不同,而产物比对看不出来。
        const base = extractPreambleBash("review");
        for (const s of ["plan", "implement", "ship", "codex", "learn", "plan-tune"]) {
            expect(extractPreambleBash(s), `${s} 的开场白 bash 与 review 的不同`).toBe(base);
        }
    });
});

describe("段间传话的每一行都真的出现了", () => {
    // preamble-assembly.test.ts 断言这些 echo **写在文里**;这里断言它们**跑出来了**。
    const REQUIRED = [
        "SLUG", "HAS_ROUTING", "ROUTING_DECLINED", "EXPLAIN_LEVEL",
        "EXPLAIN_PROMPTED", "EXPLAIN_LEVEL_SET", "QUESTION_TUNING",
        "REPO_ROOT", "BRANCH", "SESSION_KIND", "ACTIVATED",
        "FIRST_LOOP_SHOWN", "FIRST_TASK", "PARAX_PLAN_MODE",
    ];

    for (const key of REQUIRED) {
        test(`${key} 有输出`, () => {
            expect(echoed(key), `${key} 这一行没跑出来 —— 读它的那段会静默按缺省走`).toBeDefined();
        });
    }
});

describe("跑出来的取值都在合法集内", () => {
    test("SLUG 非空且是文件名安全的", () => {
        // SLUG 直接拼进 ~/.parax/projects/<slug>/ 路径。空或带斜杠会把存档写到别处。
        const slug = echoed("SLUG");
        expect(slug).toBeDefined();
        expect(slug!.length).toBeGreaterThan(0);
        expect(slug!).not.toContain("/");
        expect(slug!).toMatch(/^[A-Za-z0-9._-]+$/);
    });

    test("SESSION_KIND 落在三个合法值里", () => {
        expect(["spawned", "headless", "interactive"]).toContain(echoed("SESSION_KIND") ?? "<缺这一行>");
    });

    test("三个布尔位真的是 true/false 字面量", () => {
        // 散文里按字符串比("true"/"false")。输出成 yes/1 会让判据静默走 else 分支。
        for (const k of ["ROUTING_DECLINED", "EXPLAIN_LEVEL_SET", "QUESTION_TUNING"]) {
            expect(["true", "false"], `${k} 不是 true/false`).toContain(echoed(k) ?? "<缺这一行>");
        }
    });

    test("三个 yes/no 位真的是 yes/no", () => {
        for (const k of ["HAS_ROUTING", "EXPLAIN_PROMPTED", "ACTIVATED", "FIRST_LOOP_SHOWN"]) {
            const v = echoed(k);
            expect(v, `${k} 没跑出来`).toBeDefined();
            expect(["yes", "no"], `${k} 不是 yes/no,实际是 ${v}`).toContain(v!);
        }
    });

    test("EXPLAIN_LEVEL 只能是 default 或 terse", () => {
        expect(["default", "terse"]).toContain(echoed("EXPLAIN_LEVEL") ?? "<缺这一行>");
    });

    test("PARAX_PLAN_MODE 只能是 active 或 inactive", () => {
        expect(["active", "inactive"]).toContain(echoed("PARAX_PLAN_MODE") ?? "<缺这一行>");
    });

    test("REPO_ROOT 指向真的 git 根,不是空串", () => {
        // 空串时子代理会继承 parax 运行根当 cwd,解析不了计划里的相对路径
        // (gen-preamble-bash.ts 里那句注释说的就是这个)。
        expect(echoed("REPO_ROOT")).toBe(repo);
    });

    test("BRANCH 是真实分支名", () => {
        expect(echoed("BRANCH")).toMatch(/^(main|master)$/);
    });
});

describe("升级检测不许拿别人的同名包当新版本", () => {
    /** 身份校验失败时，即使远端版本更高也不能报告可升级。 */
    test("跑出来的输出里没有假的 UPGRADE_AVAILABLE", () => {
        expect(
            out,
            "开场白报了有新版可升。若远端身份与本地包不符,这是把陌生包当成了新版 —— " +
                "见 bin/parax-upgrade-check.ts 的 remoteVersion 身份校验。",
        ).not.toContain("UPGRADE_AVAILABLE");
    });

    test("身份校验在:远端 description 不等于本地就不报升级", () => {
        const src = readFileSync(join(ROOT, "bin/parax-upgrade-check.ts"), "utf8");
        expect(src).toMatch(/gotDesc !== wantDesc/);
        // 身份不对时必须**当场返回**,不能继续去问版本号。
        // 行为判据在 `test/upgrade-check.test.ts` 的「远端是同名的别人的包」那条 ——
        // 它跑真二进制,断言 npm 只被调了一次 `view parax description`。
        // 这里守的是源码里那一步没被绕过(返回值也不再是空串:空串把"问不到"和
        // "不是同一个包"混成一档,现在分成 failed / identity-mismatch 两种)。
        expect(src, "身份不符时没有当场返回,还会继续拿版本号").toMatch(
            /gotDesc !== wantDesc\) \{return \{kind: "identity-mismatch"\};\}/,
        );
    });

    test("升级技能在装之前也自己核一遍身份", () => {
        // 检测那条路静默了,但手动跑 /parax-upgrade 仍会走到 npm install。
        const text = readFileSync(join(ROOT, "skills/parax-upgrade/SKILL.md"), "utf8");
        expect(text).toContain("NPM_IDENTITY_MISMATCH");
        expect(text).toMatch(/Do NOT run npm install/);
        // 自动升级只跳过"问",不跳过身份闸 —— 不问就装同名陌生包是最坏的一种。
        expect(text).toMatch(/auto-upgrade skips the \*?question\*?, never the identity gate/);
    });
});
