/**
 * @fileoverview 用独立的旧账号库和项目库验证单库迁移与失败留底
 */
import {Database} from "bun:sqlite";
import {afterEach, beforeEach, expect, spyOn, test} from "bun:test";
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ensureLocalIdentity, paraxDbPath, withParaxDb, withParaxDbReadOnly} from "../lib/db";
import {migrateLegacyDatabasesIfNeeded} from "../lib/db/migrate";

let root: string;
let account: string;

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "migration #"));
    account = join(root, "account.db");
});

afterEach(() => {
    rmSync(root, {recursive: true});
});

// 样本只为重复的审计和设备字段指定插入默认值
const audit = `id TEXT PRIMARY KEY, created_by TEXT DEFAULT 'author', created_at TEXT DEFAULT 'created',
    updated_by TEXT DEFAULT 'author', updated_at TEXT DEFAULT 'updated', deleted_by TEXT, deleted_at TEXT`;
const sync = "sync_status TEXT DEFAULT 'pending', server_seq INTEGER DEFAULT 0";
const common = `${audit}, machine_id TEXT DEFAULT 'device', ${sync}`;

/**
 * 写入旧账号库，当前用户与项目创建人各有独立的身份
 * @param extra 附加的账号记录
 */
function seedAccount(extra = ""): void {
    using db = new Database(account);
    db.run(`PRAGMA journal_mode = WAL; PRAGMA user_version = 1;
        CREATE TABLE parax_users (${common}, username TEXT, email TEXT);
        CREATE TABLE parax_machines (${audit}, ${sync}, user_id TEXT, label TEXT, kind TEXT, hostname TEXT,
            os_type TEXT, arch TEXT, parax_version TEXT, agents_json TEXT DEFAULT '[]');
        CREATE TABLE parax_user_configs (${common}, user_id TEXT, routing_declined INTEGER, branch_naming_default TEXT,
            update_check INTEGER, api_recovery_enabled INTEGER, external_reviews TEXT, skip_eng_review INTEGER, careful_patterns TEXT);
        CREATE TABLE parax_projects (${common}, slug TEXT, name TEXT, description TEXT DEFAULT '',
            git_remote TEXT, mirror_remotes_json TEXT DEFAULT '[]');
        CREATE TABLE parax_sync_state (state_key TEXT PRIMARY KEY, updated_at TEXT, state_value TEXT);
        INSERT INTO parax_users (id, username, email) VALUES ('me','Local',''), ('author','Writer',NULL);
        INSERT INTO parax_machines (id, user_id, label, kind, hostname, os_type, arch, parax_version)
            VALUES ('device','me','Laptop','local','host','linux','x64','1');
        INSERT INTO parax_sync_state VALUES ('current_user_id','t1','me'), ('current_machine_id','t2','device'), ('cursor','t3','12');
        ${extra}`);
}

// 保留旧项目库的实际业务列，独立于单库建表语句
const projectColumns = {
    parax_plans: `plan_key, branch, title, supersedes_id, restore_point_id, implementation_tasks_placeholder,
        problem_statement, motivation, constraints, narrowest_wedge, non_goals, premises, approaches_considered,
        recommended_approach, risks_and_drawbacks, dependencies, open_questions, success_criteria, distribution_plan,
        next_steps, independent_review_evidence, reviewer_concerns, proposed_design, approved_design_direction,
        approved_mockups_json, failure_modes_json, eng_failure_modes_json, implementation_tasks_json, review_report`,
    parax_plan_restores: "plan_id, branch, commit_sha, captured_at, original_plan",
    parax_plan_directions: "feature_name, feature_slug, mode, branch, direction_date, status DEFAULT 'active', archived_at, content",
    parax_cases: "plan_id, content",
    parax_phase_tasks: `run_id, record_kind DEFAULT 'task', task_order, phase, plan_id, branch, commit_sha, priority,
        component DEFAULT '', files_json DEFAULT '[]', effort_human DEFAULT '', effort_cc DEFAULT '', title DEFAULT '',
        source_finding DEFAULT '', verify DEFAULT ''`,
    parax_learnings: "category, topic_key, insight, confidence, source, skill_name, files_json, is_trusted DEFAULT 0",
    parax_decisions: `action, decision, rationale, alternatives, supersedes_id, scope DEFAULT 'repo', branch, issue_ref,
        decided_at DEFAULT 'today', archived_at, session_ref, source DEFAULT 'user', confidence`,
    parax_reviews: "kind, status, mode, via, branch, commit_sha, plan_id, details_json DEFAULT '{}'",
    parax_test_plans: "source, branch, repo, generated_on, plan_id, content",
    parax_test_evidence: "branch, label, command, is_redacted, exit_code, duration_s, commit_sha, is_dirty, log_rel_path",
    parax_designs: "kind, run_key, board_id, domain, screen, branch, plan_id, content DEFAULT '', meta_json DEFAULT '{}'",
    parax_qa_runs: `owner, state DEFAULT 'open', result, target_revision, commit_sha, source_dirty, baseline_run_id,
        plan_id, finalized_at, report, details_json DEFAULT '{}', visual_comparison_json`,
    parax_project_configs: `base_branch, branch_naming_mode, branch_naming_pattern, protected_branches_json DEFAULT '[]',
        no_test_bootstrap DEFAULT 0, careful_patterns DEFAULT ''`,
    parax_checkpoints: "checkpoint_key, branch, title, status, files_modified_json DEFAULT '[]', session_duration_s, content",
    parax_assets: "rel_path, mime_type, size_bytes, owner_table, owner_id, remote_key, local_state DEFAULT 'present'",
};

/**
 * 在指定项目目录创建旧库，保留一条过期的全文索引
 * @param slug 旧库所在目录名
 * @param rows 业务记录
 */
function seedProject(slug: string, rows: string): string {
    const dir = join(root, "projects", slug);
    mkdirSync(dir, {recursive: true});
    const path = join(dir, "index.db");
    using db = new Database(path);
    db.run(`PRAGMA journal_mode = WAL; PRAGMA user_version = 1;
        CREATE VIRTUAL TABLE parax_search_fts USING fts5(source_table UNINDEXED, source_id UNINDEXED, title, content, tags);
        INSERT INTO parax_search_fts VALUES ('parax_plans','gone','obsolete','stale','');`);
    for (const [table, columns] of Object.entries(projectColumns)) {
        db.run(`CREATE TABLE ${table} (${common}, project_id TEXT DEFAULT 'p-${slug}', ${columns})`);
    }
    if (rows) {
        db.run(rows);
    }
    return path;
}

/**
 * 核对同一次预检汇总的各条错误
 * @param details 应出现的表列和记录标识
 */
function expectPreflight(...details: RegExp[]): void {
    try {
        migrateLegacyDatabasesIfNeeded(root);
    } catch (error) {
        const message = (error as Error).message;
        expect(message).toStartWith("Legacy migration preflight failed:");
        for (const detail of details) {
            expect(message).toMatch(detail);
        }
        return;
    }
    throw new Error("Expected preflight to reject the migration");
}

const projects = `INSERT INTO parax_projects (id, slug, name) VALUES ('p-a','a','Alpha'), ('p-b','b','Beta')`;

test("empty roots stay empty and an existing database always wins", () => {
    expect(migrateLegacyDatabasesIfNeeded(root)).toBe(false);
    expect(readdirSync(root)).toEqual([]);
    withParaxDb(root, db => db.run("INSERT INTO parax_local_state VALUES ('sentinel','saved','now')"));
    seedProject("a", "");
    expect(migrateLegacyDatabasesIfNeeded(root)).toBe(false);
    expect(withParaxDbReadOnly(root, db => db.query("SELECT * FROM parax_local_state").values())).toEqual([["sentinel", "saved", "now"]]);
});

test("a project without an account stops before creating the target", () => {
    const path = seedProject("a", "");
    const original = readFileSync(path);
    expect(() => migrateLegacyDatabasesIfNeeded(root)).toThrow(/account\.db/);
    expect(readdirSync(root)).toEqual(["projects"]);
    expect(readFileSync(path)).toEqual(original);
});

test("an inaccessible legacy project stops both reads and migration before creating a target", () => {
    const path = seedProject("a", "");
    const dir = join(root, "projects", "a");
    const original = readFileSync(path);
    chmodSync(dir, 0);
    try {
        expect(() => withParaxDbReadOnly(root, () => true)).toThrow(/EACCES/);
        seedAccount(projects);
        expect(() => withParaxDb(root, () => true)).toThrow(/EACCES/);
        expect(readdirSync(root).sort()).toEqual(["account.db", "projects"]);
    } finally {
        chmodSync(dir, 0o700);
    }
    expect(readFileSync(path)).toEqual(original);
});

test.each(["primary", "mirror"])("the first write keeps the registered project for a legacy %s remote", (kind) => {
    const remote = "example.org/Acme/App";
    const addresses = kind === "primary" ? `'${remote}', '[]'` : `NULL, '["${remote}"]'`;
    seedAccount(`INSERT INTO parax_projects (id, slug, name, git_remote, mirror_remotes_json, deleted_at) VALUES
        ('old','gone','Removed',${addresses},'t'), ('p','app','App',${addresses},NULL);`);
    const original = readFileSync(account);
    const cwd = join(root, "repo");
    mkdirSync(cwd);
    const env = {...process.env, HOME: cwd, PARAX_STATE_ROOT: root, PARAX_PROJECT_SLUG: ""};
    for (const args of [["init", "-q"], ["config", "remote.origin.url", `https://${remote}.git`]]) {
        expect(Bun.spawnSync(["git", ...args], {cwd, env}).exitCode).toBe(0);
    }
    const cli = [process.execPath, join(import.meta.dir, "../bin/parax-learning.ts")];
    const read = Bun.spawnSync([...cli, "search"], {cwd, env});
    expect(read.exitCode).toBe(1);
    expect(read.stderr.toString()).toContain("authorized write");
    expect(readdirSync(root).sort()).toEqual(["account.db", "repo"]);
    const input = {type: "tool", key: "first", insight: "Read the current branch.", confidence: 8};
    const write = Bun.spawnSync([...cli, "log"], {cwd, env, stdin: Buffer.from(JSON.stringify(input))});
    expect(write.exitCode, write.stderr.toString()).toBe(0);
    expect(readFileSync(account)).toEqual(original);
    withParaxDb(root, db => {
        expect(db.query(`SELECT slug, topic_key FROM parax_projects p LEFT JOIN parax_learnings l
            ON p.id = l.project_id`).values()).toEqual([["app", "first"]]);
        db.run("UPDATE parax_projects SET git_remote = NULL, mirror_remotes_json = '[]' WHERE id = 'p'");
    });
    const slug = Bun.spawnSync([process.execPath, join(import.meta.dir, "../bin/parax-slug.ts")], {cwd, env});
    expect(slug.exitCode, slug.stderr.toString()).toBe(0);
    expect(slug.stdout.toString()).toBe("Acme-App");
});

test("account-only migration preserves explicit defaults and lets v2 fill nulls", () => {
    seedAccount(`UPDATE parax_machines SET agents_json = char(9) || ' [] ' || char(10);
        INSERT INTO parax_users (id, username) VALUES ('other','Other');
        INSERT INTO parax_user_configs (id, user_id, routing_declined, branch_naming_default, update_check,
            api_recovery_enabled, external_reviews, skip_eng_review, careful_patterns) VALUES
            ('a','me',0,'ask',1,1,'enabled',0,'custom'), ('b','author',NULL,NULL,NULL,NULL,NULL,NULL,NULL),
            ('c','other',1,'smart',0,0,'disabled',1,'');`);
    const original = readFileSync(account);
    expect(migrateLegacyDatabasesIfNeeded(root)).toBe(true);
    expect(readdirSync(root).sort()).toEqual(["account.db", "parax.db"]);
    expect(readFileSync(account)).toEqual(original);
    if (process.platform !== "win32") {
        expect(statSync(paraxDbPath(root)).mode & 0o777).toBe(0o600);
    }
    withParaxDbReadOnly(root, db => {
        expect(db.query("PRAGMA user_version").get()).toEqual({user_version: 2});
        expect(db.query("PRAGMA journal_mode").get()).toEqual({journal_mode: "delete"});
        expect(db.query("SELECT * FROM parax_local_state ORDER BY state_key").values()).toEqual([
            ["current_machine_id", "device", "t2"], ["current_user_id", "me", "t1"],
        ]);
        const keys = '["routing_declined","branch_naming_default","update_check","api_recovery_enabled","external_reviews","skip_eng_review"]';
        const fields = ["author", "created", "author", "updated"];
        expect(db.query("SELECT * FROM parax_user_configs ORDER BY id").values()).toEqual([
            ["a", ...fields, "me", 0, "ask", 1, 1, "enabled", 0, "custom", keys, 4],
            ["b", ...fields, "author", 0, "ask", 1, 1, "enabled", 0, "", "[]", 4],
            ["c", ...fields, "other", 1, "smart", 0, 0, "disabled", 1, "", keys, 4],
        ]);
    });
    withParaxDb(root, db => {
        expect(ensureLocalIdentity(db)).toEqual({userId: "me", machineId: "device"});
        db.run("UPDATE parax_user_configs SET max_concurrency = 7 WHERE user_id = 'me'");
    });
    expect(migrateLegacyDatabasesIfNeeded(root)).toBe(false);
    expect(withParaxDbReadOnly(root, db => db.query("SELECT max_concurrency FROM parax_user_configs WHERE user_id = 'me'").get()))
        .toEqual({max_concurrency: 7});
});

test("preflight reports all five discarded columns with row ids and leaves both files intact", () => {
    seedAccount(`${projects}; UPDATE parax_users SET email = ' ' WHERE id = 'me';
        UPDATE parax_machines SET agents_json = '[1]';`);
    const path = seedProject("a", `INSERT INTO parax_assets (id, remote_key, local_state) VALUES ('img','key','missing');
        INSERT INTO parax_test_plans (id, plan_id) VALUES ('test','plan');`);
    const originals = [readFileSync(account), readFileSync(path)];
    expectPreflight(/parax_users\.email.*me/,
        /parax_machines\.agents_json.*device/,
        /parax_assets\.remote_key.*img/,
        /parax_assets\.local_state.*img/,
        /parax_test_plans\.plan_id.*test/);
    expect(readdirSync(root).sort()).toEqual(["account.db", "projects"]);
    expect([readFileSync(account), readFileSync(path)]).toEqual(originals);
});

test("live project rows keep their owners, append order and searchable content across projects", () => {
    seedAccount(`${projects}; INSERT INTO parax_projects (id, slug, name, deleted_at) VALUES ('old','old','Removed','t');
        INSERT INTO parax_users (id, email, deleted_at) VALUES ('gone','discard','t');
        INSERT INTO parax_machines (id, user_id, agents_json, deleted_at) VALUES ('gone','unknown','[1]','t');
        INSERT INTO parax_user_configs (id, user_id, external_reviews) VALUES ('x','me','enabled');`);
    const path = seedProject("a", `
        INSERT INTO parax_plans (id, plan_key, branch, title, problem_statement, restore_point_id)
            VALUES ('plan','plan.md','main','Example','Searchable','restore');
        INSERT INTO parax_plan_restores (id, plan_id, branch, commit_sha, captured_at, original_plan)
            VALUES ('restore','plan','main','rev','t','original');
        INSERT INTO parax_plan_directions (id, feature_name, feature_slug, mode, branch, direction_date, content)
            VALUES ('dir','Topic','topic','SCOPE_EXPANSION','main','today','Direction');
        INSERT INTO parax_cases (id, plan_id, content) VALUES ('case','plan','Scenario');
        INSERT INTO parax_phase_tasks (id, run_id, task_order, phase, plan_id, branch, commit_sha)
            VALUES ('task','run',1,'plan-review','plan','main','rev');
        INSERT INTO parax_learnings (id, category, topic_key, insight, confidence, files_json)
            VALUES ('prior','tool','key','Obsolete',5,NULL), ('new','tool','key','Latest',6,'["tool.ts"]');
        INSERT INTO parax_reviews (id, kind, plan_id) VALUES ('review','plan-review','plan');
        INSERT INTO parax_test_plans (id, source, branch, repo, generated_on, content, plan_id)
            VALUES ('tests','ship','main','demo','today','Coverage','');
        INSERT INTO parax_test_evidence (id, branch, label, command, is_redacted, exit_code, duration_s)
            VALUES ('z','main','check','run',0,0,1.5), ('a','main','check','run',0,1,2.5);
        INSERT INTO parax_designs (id, kind, run_key, plan_id, content) VALUES ('design','approval','r','plan','Sketch');
        INSERT INTO parax_qa_runs (id, owner, commit_sha, source_dirty, plan_id, report) VALUES ('qa','qa','rev',0,'plan','Report');
        INSERT INTO parax_project_configs (id, base_branch) VALUES ('config','main');
        INSERT INTO parax_checkpoints (id, checkpoint_key, branch, title, status, content)
            VALUES ('cp','k','main','Saved','completed','Continue');
        INSERT INTO parax_assets (id, rel_path, mime_type, size_bytes, owner_table, owner_id, remote_key)
            VALUES ('image','a.png','image/png',15,'parax_designs','design','');`);
    seedProject("b", `INSERT INTO parax_plans (id, plan_key, branch, title, problem_statement)
            VALUES ('other','plan.md','main','Another','Searchable');
        INSERT INTO parax_plans (id, project_id, deleted_at) VALUES ('plan','wrong','t');
        INSERT INTO parax_phase_tasks (id, run_id, task_order, plan_id, deleted_at) VALUES ('task','run',1,'missing','t');
        INSERT INTO parax_assets (id, remote_key, local_state, deleted_at) VALUES ('old','key','remote','t');
        INSERT INTO parax_test_plans (id, plan_id, deleted_at) VALUES ('old','key','t');
        INSERT INTO parax_checkpoints (id, created_by, deleted_at) VALUES ('old','missing','t');`);
    const original = readFileSync(path);
    expect(migrateLegacyDatabasesIfNeeded(root)).toBe(true);
    expect(readFileSync(path)).toEqual(original);
    withParaxDbReadOnly(root, db => {
        expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
        expect(db.query(`SELECT c.name FROM pragma_table_list t, pragma_table_info(t.name) c
            WHERE c.name IN ('deleted_at','deleted_by','sync_status','server_seq','machine_id')`).all()).toEqual([]);
        expect(db.query("SELECT project_id, user_id, created_by FROM parax_project_members ORDER BY project_id").values())
            .toEqual([["p-a", "me", "me"], ["p-b", "me", "me"]]);
        expect(db.query("SELECT slug FROM parax_projects WHERE local_path IS NULL ORDER BY slug").values()).toEqual([["a"], ["b"]]);
        expect(db.query("SELECT explicit_keys_json FROM parax_user_configs").values()).toEqual([['["external_reviews"]']]);
        expect(db.query("SELECT created_by, user_id, checkpoint_key, content FROM parax_context_checkpoints").values())
            .toEqual([["author", "author", "k", "Continue"]]);
        expect(db.query("SELECT original_plan FROM parax_plan_restores").values()).toEqual([["original"]]);
        expect(db.query("SELECT id FROM parax_phase_tasks").values()).toEqual([["task"]]);
        expect(db.query("SELECT id FROM parax_reviews").values()).toEqual([["review"]]);
        expect(db.query("SELECT exit_code, duration_s FROM parax_test_evidence ORDER BY rowid").values()).toEqual([[0, 1.5], [1, 2.5]]);
        expect(db.query("SELECT base_branch FROM parax_project_configs").values()).toEqual([["main"]]);
        expect(db.query("SELECT rel_path, owner_id FROM parax_assets").values()).toEqual([["a.png", "design"]]);
        expect(db.query("SELECT name FROM pragma_table_info('parax_search_fts') ORDER BY cid").values().flat())
            .toEqual(["project_id", "source_table", "source_id", "title", "content", "tags"]);
        expect(db.query("SELECT project_id, source_id FROM parax_search_fts WHERE parax_search_fts MATCH 'Searchable' ORDER BY project_id").values())
            .toEqual([["p-a", "plan"], ["p-b", "other"]]);
        expect(db.query("SELECT source_table, source_id FROM parax_search_fts WHERE project_id = 'p-a' ORDER BY source_table").values()).toEqual([
            ["parax_cases", "case"], ["parax_context_checkpoints", "cp"], ["parax_designs", "design"], ["parax_learnings", "new"],
            ["parax_plan_directions", "dir"], ["parax_plans", "plan"], ["parax_qa_runs", "qa"], ["parax_test_plans", "tests"],
        ]);
        expect(db.query("SELECT * FROM parax_search_fts WHERE parax_search_fts MATCH 'obsolete'").all()).toEqual([]);
    });
});

test("only referenced deleted decisions survive and only current decisions are searchable", () => {
    seedAccount(projects);
    seedProject("a", `INSERT INTO parax_decisions (id, action, decision, supersedes_id, deleted_at, archived_at) VALUES
        ('old','decide','Outdated',NULL,'t',NULL), ('replace','supersede',NULL,'old',NULL,NULL),
        ('private','decide','Private',NULL,'t',NULL), ('remove','redact',NULL,'private',NULL,NULL),
        ('visible','decide','Current','old',NULL,NULL), ('archived','decide','Past',NULL,NULL,'t'),
        ('hidden','decide','Hidden',NULL,NULL,NULL), ('hide','redact',NULL,'hidden',NULL,NULL),
        ('orphan','decide','Gone',NULL,'t',NULL), ('removed','redact',NULL,'orphan','t',NULL)`);
    seedProject("b", "INSERT INTO parax_decisions (id, action, decision, deleted_at) VALUES ('old','decide','Unrelated','t')");
    expect(migrateLegacyDatabasesIfNeeded(root)).toBe(true);
    withParaxDbReadOnly(root, db => {
        expect(db.query("SELECT id FROM parax_decisions ORDER BY id").values().flat())
            .toEqual(["archived", "hidden", "hide", "old", "private", "remove", "replace", "visible"]);
        expect(db.query(`SELECT id FROM parax_decisions d WHERE d.action = 'decide' AND d.archived_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM parax_decisions e WHERE e.project_id = d.project_id
                AND e.supersedes_id = d.id AND e.action IN ('supersede','redact'))`).values()).toEqual([["visible"]]);
        expect(db.query("SELECT * FROM parax_search_fts").values()).toEqual([["p-a", "parax_decisions", "visible", "Current", "Current", "repo"]]);
    });
});

test("preflight rejects missing local membership and dangling account owners", () => {
    seedAccount(`${projects}; DELETE FROM parax_sync_state WHERE state_key = 'current_user_id';
        INSERT INTO parax_user_configs (id, user_id) VALUES ('bad','ghost');
        UPDATE parax_machines SET user_id = 'ghost';`);
    expectPreflight(/current_user_id/, /parax_machines\.user_id/, /parax_user_configs\.user_id/);
    expect(readdirSync(root)).toEqual(["account.db"]);
});

test("a missing machine pointer stops migration before the next identity write can collide", () => {
    seedAccount("DELETE FROM parax_sync_state WHERE state_key = 'current_machine_id'");
    expectPreflight(/current_machine_id/);
    expect(readdirSync(root)).toEqual(["account.db"]);
});

test("project rows must belong to the registered slug and checkpoints to an active user", () => {
    seedAccount(projects);
    seedProject("a", `INSERT INTO parax_checkpoints (id, created_by, project_id) VALUES ('entry','ghost','p-b')`);
    seedProject("unknown", "INSERT INTO parax_reviews (id) VALUES ('missing')");
    expectPreflight(/parax_checkpoints\.created_by/, /parax_checkpoints\.project_id/, /unknown/);
    expect(readdirSync(root).sort()).toEqual(["account.db", "projects"]);
});

test("plan and QA references cannot resolve through another project or a deleted target", () => {
    seedAccount(projects);
    seedProject("a", `INSERT INTO parax_plans (id, deleted_at) VALUES ('gone','t');
        INSERT INTO parax_cases (id, plan_id) VALUES ('case','other');
        INSERT INTO parax_reviews (id, plan_id) VALUES ('review','gone');
        INSERT INTO parax_qa_runs (id, baseline_run_id) VALUES ('qa','absent');`);
    seedProject("b", "INSERT INTO parax_plans (id) VALUES ('other')");
    expectPreflight(/parax_cases\.plan_id.*other/, /parax_reviews\.plan_id.*gone/, /parax_qa_runs\.baseline_run_id.*absent/);
    expect(readdirSync(root).sort()).toEqual(["account.db", "projects"]);
});

test("cross-project primary keys and task positions are reported together", () => {
    seedAccount(projects);
    for (const slug of ["a", "b"]) {
        seedProject(slug, `INSERT INTO parax_plans (id) VALUES ('duplicate');
            INSERT INTO parax_phase_tasks (id, run_id, task_order, plan_id) VALUES ('${slug}','shared',1,'duplicate')`);
    }
    expectPreflight(/parax_plans\.id.*duplicate/, /run_id.*task_order.*shared/);
    expect(readdirSync(root).sort()).toEqual(["account.db", "projects"]);
});

test("failed destination constraints clean up the temporary database and release the lock for retry", () => {
    seedAccount("INSERT INTO parax_user_configs (id, user_id, update_check) VALUES ('cfg','me',2)");
    const original = readFileSync(account);
    writeFileSync(`${paraxDbPath(root)}.tmp`, "unfinished");
    expect(() => migrateLegacyDatabasesIfNeeded(root)).toThrow(/update_check/);
    expect(readFileSync(account)).toEqual(original);
    expect(readdirSync(root)).toEqual(["account.db"]);
    using writer = new Database(account);
    writer.run("UPDATE parax_user_configs SET update_check = 0");
    expect(migrateLegacyDatabasesIfNeeded(root)).toBe(true);
    expect(withParaxDbReadOnly(root, db => db.query("SELECT update_check FROM parax_user_configs").values())).toEqual([[0]]);
});

test("a lock timeout leaves the other process's files alone", () => {
    seedAccount();
    const path = paraxDbPath(root);
    mkdirSync(`${path}.migrate.lock`);
    writeFileSync(`${path}.tmp`, "in progress");
    const clock = spyOn(Date, "now").mockReturnValueOnce(0).mockReturnValue(60000);
    try {
        expect(() => migrateLegacyDatabasesIfNeeded(root)).toThrow(/timed out.*lock/i);
    } finally {
        clock.mockRestore();
    }
    expect(readFileSync(`${path}.tmp`, "utf8")).toBe("in progress");
    expect(statSync(`${path}.migrate.lock`).isDirectory()).toBe(true);
});
