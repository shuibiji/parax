/**
 * @fileoverview /freeze 的设置那一段 —— 从产物现抽，真跑。
 *
 * ## 这个 skill 分两段，此前只验了后一段
 *
 * `/freeze` 把写入限制在一个目录里。它的活是两段：
 *
 *   ① 设置边界：问路径 → 解析成绝对路径 → **解析不出来必须停** → 存盘
 *   ② 执行拦截：钩子挡住边界外的 Write/Edit
 *
 * `test/freeze-hook.test.ts` 验的是 ②（预先写好状态文件，看钩子拦不拦）。
 * ① 完全没验 —— 而**要命的那一句就在 ①**。
 *
 * ## 要命在哪：空路径会冻住整棵树
 *
 * 解析用的是 `FREEZE_DIR=$(cd "<path>" 2>/dev/null && pwd)`。路径不存在时 `cd` 失败，
 * 整个命令替换是**空串**，不报错。下一步 `FREEZE_DIR="${FREEZE_DIR%/}/"` 把空串
 * 变成 `/`，写进状态文件 —— **边界成了根目录，此后任何写入都被拒**。
 *
 * 实测确认（隔离环境跑上游那个写法）：
 *
 *   FREEZE_DIR=$(cd "/no/such/dir" 2>/dev/null && pwd)   → ""
 *   FREEZE_DIR="${FREEZE_DIR%/}/"                        → "/"
 *
 * ## 上游同一处没有这道检查
 *
 * `~/.cache/parax-gstack-ref/freeze/SKILL.md` 的第 1 步只有那一句 `cd … && pwd`，
 * 没有空值检查。parax 已经补了 `if [ -z "$FREEZE_DIR" ]` 并在注释里写明理由，
 * **但没有测试守它** —— 谁哪天觉得那三行多余删掉，没有任何东西会红。
 * 所以这一条不是对齐上游，是守住 parax 已经比它多做的那一步。
 *
 * ## 手段：散文 bash 现抽真跑
 *
 * 按被验对象的类型选：这是散文里的 bash。上游同类做法是**手抄进测试**
 * （`test/ship-version-sync.test.ts:2` 自己写着 "Mirrors the bash blocks…"，
 * 靠人记得同步）；parax 一贯从产物现抽、抽不到就抛，这里沿用。
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * 从产物里抽出设置那两步的 bash。抽不到就抛 —— 散文改了形状要当场知道，
 * 而不是让这份测试悄悄测一段不存在的代码。
 */
function extractSetupBash(): string {
    const text = readFileSync(join(ROOT, "skills/freeze/SKILL.md"), "utf8");
    const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]!);
    const resolve = blocks.find((b) => b.includes("FREEZE_DIR=$(cd"));
    const save = blocks.find((b) => b.includes("freeze-dir.txt") && b.includes("mkdir -p"));
    if (!resolve) { throw new Error("freeze/SKILL.md 里抽不到解析路径那段"); }
    if (!save) { throw new Error("freeze/SKILL.md 里抽不到存盘那段"); }
    return `${resolve}\n${save}`;
}

let home = "";
let workdir = UNINITIALIZED_DIR;

/** 把用户给的路径代进去真跑。返回完整终端结果 —— 只看 stdout 证明不了它有没有拦住。 */
function runSetup(userPath: string): {status: number; stdout: string; stderr: string} {
    const script = extractSetupBash().replaceAll("<user-provided-path>", userPath);
    const p = Bun.spawnSync(["bash", "-c", script], {
        cwd: workdir,
        env: {...process.env, HOME: home},
        stdout: "pipe", stderr: "pipe",
    });
    const dec = new TextDecoder();
    return {
        status: p.exitCode,
        stdout: dec.decode(p.stdout).trim(),
        stderr: dec.decode(p.stderr).trim(),
    };
}

const stateFile = (): string => join(home, ".parax", "freeze-dir.txt");

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "parax-freeze-home-"));
    workdir = mkdtempSync(join(tmpdir(), "parax-freeze-work-"));
});
afterEach(() => {
    for (const d of [home, workdir]) { rmSync(d, {recursive: true, force: true}); }
});

describe("路径解析不出来时必须停 —— 否则冻住整棵树", () => {
    test("不存在的路径：不写状态文件，退出码非零", () => {
        // 这是整段最要命的一条。没有它,空串会被 `${FREEZE_DIR%/}/` 变成 "/",
        // 写进状态文件后任何写入都被拒 —— 而用户以为自己只冻了一个目录。
        const r = runSetup("/no/such/dir/anywhere");
        expect(existsSync(stateFile()), "无效路径却写了状态文件").toBe(false);
        expect(r.status, "无效路径却正常退出,后面那步会接着跑").not.toBe(0);
        expect(r.stderr, "没告诉用户为什么没设成").toMatch(/not found|NOT set/i);
    });

    test("状态文件里绝不能出现光秃秃的 /", () => {
        // 直接钉后果,不只钉手段:哪天换个写法防住,这条仍然守得住。
        runSetup("/no/such/dir/anywhere");
        if (existsSync(stateFile())) {
            expect(readFileSync(stateFile(), "utf8").trim(), "边界被设成了根目录").not.toBe("/");
        }
    });

    test("空字符串路径同样拦住", () => {
        // `cd ""` 在多数 shell 里是成功的(留在当前目录),所以这条走的不是同一条路径 ——
        // 它验的是"用户什么都没输"时不会静默把 cwd 冻住。
        const r = runSetup("");
        if (existsSync(stateFile())) {
            expect(readFileSync(stateFile(), "utf8").trim()).not.toBe("/");
        }
        expect(r.status === 0 || r.stderr !== "", "既没成功也没说明原因").toBe(true);
    });
});

describe("正常路径：存下的边界形状对得上钩子的判据", () => {
    test("存的是绝对路径，且带结尾斜杠", () => {
        // 钩子按前缀比对(test/freeze-hook.test.ts)。少了结尾斜杠,`/a/bcd` 会被
        // 判成在 `/a/bc` 边界内 —— 邻居目录被误放行。
        const r = runSetup(workdir);
        expect(r.status).toBe(0);
        expect(existsSync(stateFile()), "正常路径却没写状态文件").toBe(true);
        const saved = readFileSync(stateFile(), "utf8").trim();
        expect(saved.startsWith("/"), `存的不是绝对路径: ${saved}`).toBe(true);
        expect(saved.endsWith("/"), `没有结尾斜杠: ${saved}`).toBe(true);
    });

    test("相对路径也解析成绝对路径", () => {
        // 用户很可能输 `.` 或 `./src`。存相对路径的话,钩子在别的 cwd 下比对就错了。
        const r = runSetup(".");
        expect(r.status).toBe(0);
        const saved = readFileSync(stateFile(), "utf8").trim();
        expect(saved.startsWith("/"), `相对路径没被解析: ${saved}`).toBe(true);
    });

    test("路径已经带结尾斜杠时不会变成两条", () => {
        // `${FREEZE_DIR%/}/` 就是为这个写的。变成 `//` 的话前缀比对全错。
        const saved = (() => { runSetup(`${workdir}/`); return readFileSync(stateFile(), "utf8").trim(); })();
        expect(saved).not.toMatch(/\/\/$/);
    });

    test("告诉用户边界设成了什么", () => {
        // 不回显的话,用户不知道自己冻的是哪一层 —— 尤其在输了相对路径之后。
        const r = runSetup(workdir);
        expect(r.stdout, "没回显设成了什么").toMatch(/Freeze boundary set:/);
    });
});
