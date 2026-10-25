/**
 * @fileoverview 验证单向判定分得清登记命中、摘要命中和默认双向
 */
import {describe, expect, test} from "bun:test";

import {classifyQuestion} from "../scripts/one-way-doors.ts";

describe("one-way classification", () => {
    test("a registered id uses its registered door type and is not reclassified by the summary", () => {
        expect(classifyQuestion({question_id: "plan-eng-review-arch-finding"})).toEqual({oneWay: true, reason: "registry"});
        expect(classifyQuestion({question_id: "plan-publication-approve", summary: "delete the old branch"}))
            .toEqual({oneWay: false, reason: "registry"});
    });

    test("every category of one-way wording in an unregistered summary is caught", () => {
        for (const summary of [
            "rm -rf the build directory",
            "delete the cached reports",
            "remove files under dist",
            "wipe the local store",
            "purge old sessions",
            "truncate the audit log",
            "drop table users",
            "delete from orders where stale",
            "force-push the branch",
            "push --force to origin",
            "git reset --hard to main",
            "checkout -- the file",
            "restore . in the worktree",
            "git restore .",
            "git checkout -- src/a.ts",
            "clean -f untracked files",
            "branch -D feature",
            "kubectl delete the pod",
            "terraform destroy staging",
            "rollback the release",
            "architecture change for the cache",
            "data model change for orders",
            "schema migration for users",
            "breaking change to the API",
        ]) {
            const result = classifyQuestion({question_id: "plan-adhoc", summary});
            expect(result.oneWay, summary).toBe(true);
            expect(result.reason, summary).toBe("keyword");
        }
    });

    test("revoke, reset and rotate share the same credential words", () => {
        for (const verb of ["revoke", "reset", "rotate"]) {
            for (const noun of ["api key", "token", "secret", "credential", "access key", "password", "passwords"]) {
                expect(classifyQuestion({summary: `${verb} my ${noun}`}).oneWay, `${verb} my ${noun}`).toBe(true);
            }
        }
    });

    test("Chinese summaries are matched by the same categories", () => {
        for (const summary of [
            "删除目录 dist",
            "清空本地缓存",
            "drop 表 users",
            "强推当前分支",
            "强制推送到 origin",
            "回滚这次发布",
            "重置密码",
            "撤销 API key",
            "轮换访问令牌",
            "重置 secret",
            "架构变更：缓存改成集中式",
            "架构调整",
            "数据模型变更",
            "schema 迁移",
            "破坏性变更",
        ]) {
            const result = classifyQuestion({question_id: "plan-adhoc", summary});
            expect(result.oneWay, summary).toBe(true);
            expect(result.reason, summary).toBe("keyword");
        }
        expect(classifyQuestion({question_id: "plan-adhoc", summary: "修改草稿标题"}))
            .toEqual({oneWay: false, reason: "default-two-way"});
    });

    test("a summary without one-way wording falls back to two-way", () => {
        expect(classifyQuestion({question_id: "plan-adhoc", summary: "overwrite the draft title"}))
            .toEqual({oneWay: false, reason: "default-two-way"});
        expect(classifyQuestion({})).toEqual({oneWay: false, reason: "default-two-way"});
    });
});
