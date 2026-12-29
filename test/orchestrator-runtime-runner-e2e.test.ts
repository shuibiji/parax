/**
 * @fileoverview 用本地裸仓和三家假命令验证单路编排、释槽、实盘恢复与交付
 */
import {afterEach, beforeEach, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {setMaxConcurrency} from "../lib/config/settings";
import {ensureProject, withParaxDb, withTransaction, withParaxDbReadOnly, type JobRow, type JobRunRow} from "../lib/db";
import {appendEvent, createDecision} from "../lib/services/decision-log";
import {applyAutopilot} from "../lib/orchestrator/mode-autopilot";
import {isProcessAlive, terminateProcessTree} from "../lib/orchestrator/runtime-process";
import {
    claimJobForRun, claimJobLedger, completeJobAndEnqueueNext, createJobBatch, findJob, finishJobRun, markJobRunRunning,
    patchJob, readBatchSnapshot, replaceJobSummary, transitionJobStatus, updateJobBranch,
} from "../lib/orchestrator/runtime-store";
import {readPlanRow} from "../lib/services/plan";
import {seedCase, seedPlan} from "./helpers/artifact-handoff";

const root = join(import.meta.dir, "..");
const cli = join(root, "bin/parax.ts");
const slug = "app";
const branch = "feature";
const key = "app--feature-plan-20261010-123000.md";
const url = "https://example.test/app/pull/42";
const unit = {kind: "implement", command: "bun test search.test.ts", label: "unit"};
const delivery = {platform: "github", base: "main", title: "Search", body: "Verified search"};
const ledger = {coverage_pct: -1, plan_items_total: 0, plan_items_done: 0, version: "none", verification_result: "skipped", qa_run_id: "none"};
let box: string;
let repo: string;
let state: string;
let commit: string;
let env: NodeJS.ProcessEnv;

/**
 * 在隔离仓中执行真实 Git 操作
 * @param args 命令参数
 */
function git(...args: string[]) {
    return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", ...args],
        {cwd: repo, env, encoding: "utf8", stdio: "pipe"}).trim();
}

/**
 * 假命令按宿主输出原生事件，测试证据、评审和 QA 均走原生产接口
 */
function fake() {
    return `#!${process.execPath}
import {appendFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {basename} from 'node:path';
import {countActiveJobRuns} from '${root}/lib/orchestrator/runtime-store.ts';
import {annotateQaRun, createQaRun, recordQaExecution, finalizeQaRun} from '${root}/lib/services/qa.ts';
const args = process.argv.slice(2);
const tool = basename(process.argv[1]);
const {HOME: home, PARAX_STATE_ROOT: stateRoot, SCENARIO: scenario} = process.env;
const git = (...args) => execFileSync('git', ['-c','user.name=Test','-c','user.email=test@example.test',...args],{encoding:'utf8',stdio:'pipe'}).trim();
const commit = git('rev-parse','HEAD');
const emit = value => console.log(JSON.stringify(value));
if (tool === 'gh') {
    appendFileSync(home+'/queries', JSON.stringify(args)+'\\n');
    if (scenario === 'offline') {
        process.exit(2);
    }
    if (args[args.indexOf('--repo')+1] !== (scenario === 'fork' ? 'example.test/team/app' : home+'/origin') || args[args.indexOf('--base')+1] !== 'main' || args[args.indexOf('--head')+1] !== 'feature') {
        process.exit(3);
    }
    if (scenario === 'claim-changed') {
        const {withParaxDb} = await import('${root}/lib/db');
        withParaxDb(stateRoot, db => db.run("UPDATE parax_jobs SET updated_at = ?, result_summary_json = '{}'", [new Date().toISOString()]));
    }
    if (scenario==='no-pr' || scenario === 'claim-changed') {
        emit([]);
        process.exit(0);
    }
    const outdated = scenario==='old-body' || scenario==='write-error' || (scenario==='update' && !existsSync(home+'/updated'));
    emit([{headRefName:'feature',headRefOid:scenario === 'wrong' ? 'other' : commit,isCrossRepository:scenario==='fork',
        headRepositoryOwner:{login:'test'},headRepository:{name:'app'},url:'${url}',
        baseRefName:'main',title:'Search',body:outdated ? 'Old' : 'Verified search'}]);
    process.exit(0);
}
const text = tool === 'agy' ? args.find(a => a.startsWith('-p=')).slice(3) : await Bun.stdin.text();
const external = text.startsWith('Read the review prompt');
const instruction = external ? text : text.split('\\n')[1];
const rules = text.split('\\n').slice(1).join('\\n');
const input = external ? {} : JSON.parse(text.split('\\n')[0]);
const resume = args.findIndex(a => a === 'resume' || a === '--resume');
const session = resume < 0 ? tool+'-session' : args[resume+1];
const active = countActiveJobRuns(stateRoot);
appendFileSync(home+'/calls',JSON.stringify({args,active,tool,input,external,instruction,rules,session,job:process.env.PARAX_SUPERVISED_JOB_ID})+'\\n');
if (resume >= 0 && (scenario === 'expired' || (scenario === 'expire-review' && input.skill==='review'))) {
    console.error('Session not found');
    process.exit(1);
}
const save = data => writeFileSync(input.receiptPath,JSON.stringify(data));
const writer = (file,args,input) => execFileSync(process.execPath,['${root}/bin/'+file+'.ts',...args],{input:JSON.stringify(input),stdio:'pipe'});
const cleanReview = {type:'review',status:'clean',plan:'${key}',issues_found:0,critical:0,informational:0,quality_score:10};
if (scenario === 'mismatch') {
    emit({type:'thread.started',thread_id:'wrong-session'});
    emit({type:'item.completed',item:{type:'agent_message',text:'wrong'}});
    emit({type:'turn.completed'});
    process.exit(0);
}
if (external) {
    readFileSync(text.split('\\n')[1]);
} else if (scenario === 'gate' || scenario === 'wait-gate') {
    const draftPath = home+(input.gateVersion ? '/replacement' : '/draft');
    writeFileSync(draftPath,'# Plan: Search\\n');
    save({gate:'Accept?',checkpoint:{kind:'gate',draftPath,approvedVersion:1}});
    if (scenario === 'wait-gate') {
        await Bun.sleep(3000);
    }
} else if (input.skill === 'plan-design-review') {
    save(JSON.parse(process.env.DESIGN));
} else if (input.skill === 'plan-case-review' || input.skill === 'plan-eng-review') {
    const checkpoint = input.checkpoint ?? JSON.parse(process.env.PHASE);
    if (input.checkpoint) {
        const batch = JSON.parse(execFileSync(process.execPath,['${root}/bin/parax-phase-tasks.ts','read',checkpoint.runId],{encoding:'utf8'}));
        checkpoint.readBack = batch.path === checkpoint.runId && batch.metadata.phase === input.skill;
        checkpoint.publicationCommit = process.env.PUBLISHED_AT;
    }
    save({checkpoint});
} else if (input.skill === 'plan-review') {
    save({checkpoint:{planId:input.planId,...JSON.parse(process.env.PHASE)}});
} else if (input.skill === 'plan' && scenario === 'wrong-plan') {
    const {seedPlan}=await import('${root}/test/helpers/artifact-handoff.ts');
    seedPlan(stateRoot+'/projects/app','${key}','# Plan: Unrelated\\n','feature');
    save({planPath:'parax-plan://app/app--feature-plan-20261010-121500.md'});
} else if (input.skill === 'implement') {
    const receipt = process.env.UNIT_RECEIPT ? JSON.parse(process.env.UNIT_RECEIPT)
        : {checkpoint:${JSON.stringify(unit)},verificationSummary:'Title search passed; author search out of scope.'};
    save(receipt);
    if (scenario === 'wait') {
        const child = Bun.spawn(['sleep','60']);
        writeFileSync(home+'/child',String(child.pid));
        await child.exited;
    }
    if (scenario === 'lost-stderr') {
        const {unlinkSync} = await import('node:fs');
        unlinkSync(input.receiptPath.slice(0,-5)+'.stderr.log');
        process.exit(7);
    }
    if (scenario === 'rate' && !input.handoff) {
        console.error('rate_limit');
        process.exit(1);
    }
    if (scenario !== 'missing') {
        if (process.env.UNIT_DIR) {
            process.chdir(process.env.UNIT_DIR);
        }
        writeFileSync('search.ts','export const search = (books, title) => books.filter(book => book === title);');
        writeFileSync('search.test.ts', 'import {test,expect} from "bun:test"; import {search} from "./search"; test("title",()=>expect(search(["A","B"],"A")).toEqual(["A"]));');
        git('add','search.ts','search.test.ts');
        if (scenario === 'dirty' || scenario === 'drift' || scenario === 'lost-patch') {
            writeFileSync(home+'/tested',git('diff','--binary','HEAD')+'\\n');
            save({...receipt,testedPatch:home+'/tested'});
            if (scenario==='lost-patch' && process.env.TEST_AT_ROOT) {
                process.chdir('..');
            }
            writer('parax-evidence',['run','--label','unit','--','bun','test','search.test.ts']);
            if (scenario==='lost-patch') {
                git('commit','-qm','Implement search');
                process.exit(1);
            }
            if (scenario==='drift') {
                writeFileSync('search.ts','export const search = () => [];');
                git('add','search.ts');
                git('commit','-qm','Changed after tests');
            }
        } else {
            if (git('diff','--cached','--name-only')) {
                git('commit','-qm','Implement search');
            }
            writer('parax-evidence',['run','--label','unit','--','bun','test','search.test.ts']);
        }
        if (scenario==='lost-implement') {
            process.exit(1);
        }
    }
} else if (input.skill === 'review' && !input.reviewLog) {
    if (scenario === 'pending-review') {
        writer('parax-review-log',['write'],cleanReview);
    }
    writeFileSync(home+'/artifact','Review this change');
    save({reviewPath:home+'/artifact'});
    if (scenario === 'wait-review') {
        const {withParaxDb, withTransaction} = await import('${root}/lib/db');
        const {setMaxConcurrency} = await import('${root}/lib/config/settings');
        withParaxDb(stateRoot, db => withTransaction(db, setMaxConcurrency(1)));
    }
} else if (input.skill === 'review') {
    if (scenario === 'second-review') {
        writeFileSync(home+'/second','Review the revised change');
        save({reviewPath:home+'/second'});
        emit({type:'result',subtype:'error',is_error:true,session_id:session});
        process.exit(1);
    }
    if (scenario === 'pending-review') {
        process.exit(1);
    }
    if (!readFileSync(input.reviewLog,'utf8').includes('External findings')) {
        process.exit(4);
    }
    writer('parax-review-log',['write'],cleanReview);
    if (scenario === 'consumed-review') {
        process.exit(1);
    }
    save({});
} else if (input.skill === 'ship' && input.checkpoint?.kind === 'push') {
    save({gate:'Confirm delivery scope'});
} else if (input.skill === 'ship' && input.qa?.action === 'exempt_no_run') {
    if (input.checkpoint.pendingUpdate && input.checkpoint.url === '${url}') {
        writeFileSync(home+'/updated',input.receipt.body);
    }
    save({checkpoint:{kind:'pr',commit,remote:'origin',url:input.checkpoint.url},...${JSON.stringify(delivery)},ledger:${JSON.stringify(ledger)}});
    if (scenario==='write-error') {
        process.exit(1);
    }
} else if (input.skill === 'ship' && input.qa?.action === 'reuse') {
    git('-C',home+'/origin.git','fetch','-q',process.cwd(),'refs/heads/feature:refs/heads/feature');
    const prior = process.env.OLD_LEDGER;
    if (prior === 'read-error') {
        const {withParaxDb} = await import('${root}/lib/db');
        withParaxDb(stateRoot,db=>db.run("UPDATE parax_cases SET content='broken'"));
    }
    const qaId = prior ? readFileSync(home+'/old-run','utf8') : input.qa.runId;
    if (prior === 'selected' || prior === 'both') {
        writer('parax-review-log',['write'],{...${JSON.stringify(ledger)},type:'ship',status:'shipped',plan:'${key}',
            qa_run_id:input.qa.runId,qa_result:'UNVERIFIED',qa_unverified:1});
    }
    if (prior === 'old' || prior === 'both') {
        writer('parax-review-log',['write'],{...${JSON.stringify(ledger)},type:'ship',status:'shipped',plan:'${key}',
            qa_run_id:qaId,qa_result:'PASS',qa_unverified:0});
    }
    save({checkpoint:{kind:'pr',commit,remote:'origin'},...${JSON.stringify(delivery)},targetRevision:scenario==='stale' ? 'v2' : 'v1',
        ledger:{...${JSON.stringify(ledger)},qa_run_id:qaId}});
} else if (input.skill === 'qa' || input.skill === 'ship') {
    const owner = input.skill;
    if (owner==='qa' && scenario==='qa-setup' && !git('ls-files','setup.ts')) {
        writeFileSync('setup.ts','export const setup = true;');
        git('add','setup.ts');
        git('commit','-qm','QA setup');
    }
    const qaCommit = git('rev-parse','HEAD');
    const recheck = process.env.OLD_LEDGER && input.qa?.action==='start_readonly_run';
    if (recheck) {
        writeFileSync(home+'/old-run',input.qa.runId);
    }
    const unverified = scenario==='unverified' || Boolean(recheck);
    const failed = scenario==='ship-fail' || scenario==='qa-fail';
    const status = unverified ? 'UNVERIFIED' : failed ? 'FAIL' : 'PASS';
    const selected = input.plan ?? 'parax-plan://app/${key}';
    const {run,runDir}=createQaRun({stateRoot,slug:'app',owner,plan:{path:selected,basename:'${key}'},
        caseEvidence:{status:'VALID',path:'parax-case://app/${key}'},designEvidence:{paths:[]},source:{commit:qaCommit,dirty:owner==='qa' && scenario==='qa-dirty',targetRevision:scenario==='no-version' ? null : input.qa?.action==='start_readonly_run' ? 'v2' : 'v1'},
        requestedTarget:scenario==='no-version' ? 'https://example.test' : 'Search',scopeLabels:['search'],baselineRunId:null});
    const repair = owner === 'qa' && scenario === 'qa-repair' && !existsSync('repair.ts');
    if (repair) {
        recordQaExecution(runDir,{id:'red',kind:'command',scope:'search',required:true,terminal:true,status:'FAIL',startedAt:run.createdAt,
            finishedAt:run.createdAt,exitCode:1,unverifiedReason:null,evidence:[],assertions:[{name:'match',passed:false,expected:'1',actual:'0'}]},false);
        annotateQaRun(runDir,{kind:'supersede',value:{executionId:'red'}});
        annotateQaRun(runDir,{kind:'issue',value:{id:'missing',executionId:'red',summary:'Missing match',disposition:'fixed'}});
        annotateQaRun(runDir,{kind:'regression',value:{issueId:'missing',command:'search',status:'RED',executionId:'red'}});
        writeFileSync('repair.ts','export const match = true;');
        annotateQaRun(runDir,{kind:'fix',value:{issueId:'missing',files:['repair.ts'],summary:'Match title'}});
    }
    recordQaExecution(runDir,{id:'test',kind:'command',scope:'search',required:true,terminal:true,status,startedAt:run.createdAt,
        finishedAt:run.createdAt,exitCode:unverified ? null : Number(failed),unverifiedReason:unverified ? 'Permission required' : null,evidence:[],
        assertions:unverified ? [] : [{name:'match',passed:!failed,expected:'1',actual:failed ? '0' : '1'}]},repair);
    if (repair) {
        annotateQaRun(runDir,{kind:'regression',value:{issueId:'missing',command:'search',status:'GREEN',executionId:'test'}});
        git('add','repair.ts');
        git('commit','-qm','Repair title match');
        annotateQaRun(runDir,{kind:'commit',value:{issueId:'missing',commit:git('rev-parse','HEAD')}});
    }
    if (failed) {
        annotateQaRun(runDir,{kind:'issue',value:{id:'missing',executionId:'test',summary:'Missing search result',disposition:'open'}});
    }
    const stagedReportPath = home+'/report.md';
    writeFileSync(stagedReportPath,['# QA Report','## Run Identity',run.runId,'## Requested Behavior and Scope','Search',
        '## Scenario Coverage','S1','## Executions','test','## Findings',failed ? 'Missing search result' : 'None','## Fixes and Regression','None',
        '## Deferred Work','None','## Final Status',status,''].join('\\n'));
    finalizeQaRun(runDir,{stagedReportPath,endCommit:git('rev-parse','HEAD'),endDirty:false});
    save({checkpoint:{kind:'qa',runId:run.runId},planPath:selected,targetRevision:scenario==='no-version' ? null : (scenario==='stale' && owner==='ship') || (scenario==='qa-stale' && owner==='qa') ? 'v2' : 'v1'});
    if (scenario==='qa-fail' || scenario==='lost-qa') {
        process.exit(1);
    }
}
const result = external ? 'External findings' : 'Saved';
if (tool === 'codex') {
    emit({type:'thread.started',thread_id:session,model:'reported',effort:'high'});
    emit({type:'item.completed',item:{type:'agent_message',text:result}});
    emit({type:'turn.completed'});
} else if (tool === 'agy') {
    emit({status:'SUCCESS',response:result,conversation_id:session});
} else {
    emit({type:'result',subtype:'success',session_id:session,result,model:'actual',effort:'high'});
}`;
}

beforeEach(() => {
    box = mkdtempSync(join(tmpdir(), "p"));
    repo = join(box, "repo");
    state = join(box, "state");
    mkdirSync(repo);
    env = {HOME: box, TMPDIR: box, PARAX_STATE_ROOT: state, PARAX_PROJECT_SLUG: slug, PATH: `${box}${delimiter}${process.env.PATH}`};
    git("init", "-q", "-b", branch);
    git("commit", "--allow-empty", "-qm", "Initial");
    commit = git("rev-parse", "HEAD");
    git("clone", "--bare", "-q", repo, join(box, "origin.git"));
    git("remote", "add", "origin", join(box, "origin.git"));
    for (const name of ["claude", "codex", "agy", "gh"]) {
        writeFileSync(join(box, name), fake(), {mode: 0o755});
    }
});

afterEach(() => {
    rmSync(box, {recursive: true});
});

/**
 * 走公共入口并核对进程退出码和 JSON 回执
 * @param code 预期退出码
 * @param args 公共命令参数
 */
function run(code: number, ...args: string[]) {
    const child = Bun.spawnSync([process.execPath, cli, ...args], {env, cwd: repo, timeout: 10000});
    expect(child.exitCode, `${args}: ${child.stderr} ${child.stdout}`).toBe(code);
    return JSON.parse(child.stdout.toString()) as {jobs: JobRow[]; runs: JobRunRow[]; active: number; action?: string; stdoutTail?: string; stderrTail?: string};
}

/**
 * 读取一轮实际拉起的工具及各次占槽数
 */
function calls() {
    return readFileSync(join(box, "calls"), "utf8").trim().split("\n").map(line => JSON.parse(line));
}

/**
 * 准备用户接受的正式方案、已发布的阶段任务及工程评审
 * @param design 是否纳入设计评审
 */
function publish(design = false) {
    const project = join(state, "projects", slug);
    const plan = seedPlan(project, key, "# Plan: Search\n\n## Implementation Tasks\n\n_No tasks_\n\n## PARAX REVIEW REPORT\n\n| Plan Eng Review | clean |\n", branch);
    seedCase(project, plan, "### S1: Search\nGiven a book exists\nWhen I search by title\nThen the book is listed\n");
    withParaxDb(state, db => withTransaction(db, setMaxConcurrency(1)));
    const voice = {status: "clean", source: "unavailable", consensusConfirmed: 0, consensusDisagree: 0};
    const input = join(box, "batch.json");
    writeFileSync(input, JSON.stringify({planReview: {unresolved: 0, critical_gaps: 0, issues_found: 0, mode: "HOLD_SCOPE",
        scope_proposed: 0, scope_accepted: 0, scope_deferred: 0}, planReviewVoice: voice, engineeringReviewVoice: voice,
        designReview: design ? {status: "clean", unresolved: 0, issuesFound: 0, visualStatus: "pass"} : null,
        engineeringReview: {status: "clean", unresolved: 0, issuesFound: 0, criticalGaps: 0, mode: "FULL_REVIEW"}}));
    const options = {cwd: repo, env, encoding: "utf8", stdio: "pipe"} as const;
    for (const phase of ["plan-review", "plan-case-review", "plan-eng-review"]) {
        execFileSync(process.execPath, [join(root, "bin/parax-phase-tasks.ts"), "publish", phase, plan, plan], options);
    }
    const log = join(root, "bin/parax-review-log.ts");
    execFileSync(process.execPath, [log, "write-autoplan", plan, input], options);
    execFileSync(process.execPath, [log, "write"], {...options,
        input: JSON.stringify({type: "plan-case-review", plan: key, via: "autoplan", status: "clean", unresolved: 0, issues_found: 0})});
    return readPlanRow(state, slug, key).id;
}

/**
 * 留下指定业务停点及原生会话，模拟写入后中断
 * @param skill 任务阶段
 * @param receipt 业务停点
 * @param kind 上次调用角色
 */
function interrupted(skill: JobRow["skill_name"], receipt: object, kind: "review" | "step" = "step") {
    return withParaxDb(state, db => {
        const row = createJobBatch(db, {project_id: ensureProject(db, {slug}).id, workflow_mode: "standard", jobs: [{skill_name: skill,
            assignment: "Search", agent_code: "claude", execution_mode: "current", worktree_branch: branch, worktree_path: repo,
            result_summary_json: JSON.stringify({receipt})}]})[0]!;
        const claim = claimJobForRun(db, row.id, "queued", kind, kind === "review" ? "codex" : "claude");
        if (claim.status !== "claimed") {
            throw new Error(claim.status);
        }
        markJobRunRunning(db, claim.run, row.result_summary_json!);
        finishJobRun(db, claim.run, {status: "interrupted", exit_code: null, cli_session_id: "exact-session"});
        return row.id;
    });
}

/**
 * 让另一项目的单路调用在子进程退出后继续占用唯一槽位
 * @param supervisorPid 负责验收和交接的父进程号
 */
function pendingSettlement(supervisorPid: number) {
    return withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(1));
        const job = createJobBatch(db, {project_id: ensureProject(db, {slug: "other"}).id, workflow_mode: "guided", jobs: [
            {skill_name: "implement", assignment: "Index", agent_code: "claude", execution_mode: "current", worktree_path: repo, worktree_branch: branch},
        ]})[0]!;
        const claim = claimJobForRun(db, job.id, "queued", "step", "claude");
        if (claim.status !== "claimed") {
            throw new Error(claim.status);
        }
        markJobRunRunning(db, claim.run, JSON.stringify({pid: 2147483647, supervisorPid}));
        return {job, run: claim.run};
    });
}

test.each(["ledger", "branch", "summary", "patch"])("a %s update records the current job editor", operation => {
    withParaxDb(state, db => {
        const [job] = createJobBatch(db, {project_id: ensureProject(db, {slug}).id, workflow_mode: "standard",
            jobs: [{skill_name: "implement", assignment: "Search", agent_code: "claude", execution_mode: "current",
                worktree_branch: branch, result_summary_json: "{}"}]});
        db.run("UPDATE parax_jobs SET created_by = 'previous', updated_by = 'previous' WHERE id = ?", [job!.id]);
        const before = findJob(db, job!.id)!;
        const summary = JSON.stringify({ledgerPid: process.pid});
        if (operation === "ledger") {
            expect(claimJobLedger(db, before, summary)).toBe(1);
        } else if (operation === "branch") {
            expect(updateJobBranch(db, before, "approved", new Date().toISOString())).toBe(1);
        } else if (operation === "summary") {
            replaceJobSummary(db, before, summary);
        } else {
            patchJob(db, before, summary);
        }
        expect(findJob(db, before.id)!.updated_by).toBe(job!.updated_by);
    });
});

test("a single-lane launch reclaims the only slot after another project's child and supervisor exit", () => {
    const other = pendingSettlement(2147483646);
    const result = run(0, "orchestrate", "--skill", "implement");
    expect(result).toMatchObject({active: 0, jobs: [{status: "completed"}], runs: [{status: "ok"}]});
    expect(readBatchSnapshot(state, other.job.batch_id)!.runs).toMatchObject([
        {id: other.run.id, status: "interrupted", exit_code: null, finished_at: expect.any(String)},
    ]);
    expect(calls().map(call => call.active)).toEqual([1]);
});

if (process.platform === "linux") {
    test("a reclaimed slot still blocks resume while a detached worker survives", async () => {
        const other = pendingSettlement(2147483646);
        const owner = Bun.spawn([process.execPath, "-e", ""], {detached: true});
        await owner.exited;
        const survivor = Bun.spawn([process.execPath, "-e", "await Bun.sleep(15000)"], {
            detached: true, env: {...env, PARAX_SUPERVISED_JOB_ID: other.job.id},
        });
        try {
            withParaxDb(state, db => patchJob(db, {id: other.job.id, status: "running"},
                JSON.stringify({pid: owner.pid, processGroupId: owner.pid})));
            env.SCENARIO = "gate";
            run(0, "orchestrate");
            expect(readBatchSnapshot(state, other.job.batch_id)!.runs[0]?.status).toBe("interrupted");
            env.PARAX_PROJECT_SLUG = "other";
            expect(run(1, "resume", other.job.id).action).toBe("blocked");
            expect(isProcessAlive(survivor.pid)).toBeTrue();
            const stopped = run(0, "stop", other.job.id);
            expect(stopped).toMatchObject({active: 0, jobs: [{id: other.job.id, status: "blocked"}]});
            expect(JSON.parse(stopped.jobs[0]!.result_summary_json!).escapedDescendants).toContain(survivor.pid);
            expect(run(1, "resume", other.job.id).action).toBe("blocked");
        } finally {
            survivor.kill();
            await survivor.exited;
        }
    });
}

test("resume continues when another launch reclaims the dead run after the snapshot", () => {
    const other = pendingSettlement(2147483646);
    // 在恢复方首次探活时让另一项目完成认领，固定快照与结清的先后顺序
    const preload = join(box, "contender.js");
    writeFileSync(preload, `import {execFileSync} from 'node:child_process';
const kill = process.kill;
process.kill = (pid, signal) => {
    if (pid === 2147483647 && signal === 0) {
        process.kill = kill;
        execFileSync(process.execPath, ['${cli}', 'orchestrate'], {env: {...process.env, PARAX_PROJECT_SLUG: 'app', SCENARIO: 'gate'}});
    }
    return kill.call(process, pid, signal);
};`);
    const result = execFileSync(process.execPath, ["--preload", preload, join(root, "lib/orchestrator/runtime-runner.ts"), "resume", other.job.id],
        {cwd: repo, env: {...env, PARAX_PROJECT_SLUG: "other"}, encoding: "utf8"});
    expect(JSON.parse(result)).toMatchObject({action: "gate_pending", active: 0, jobs: [{id: other.job.id, status: "gate_pending"}],
        runs: [{id: other.run.id, status: "interrupted", exit_code: null}]});
    expect(calls().map(call => call.input.skill)).toEqual(["plan"]);
});

test("a single-lane launch waits for the live supervisor to settle and hand off once", () => {
    const other = pendingSettlement(process.pid);
    const waiting = run(0, "orchestrate", "--skill", "implement");
    expect(waiting).toMatchObject({active: 1, jobs: [{status: "queued"}], runs: []});
    expect(run(0, "status", "--batch", other.job.batch_id, "--json")).toEqual({active: 1, jobs: [], runs: []});
    expect(readBatchSnapshot(state, other.job.batch_id)!.runs).toMatchObject([{id: other.run.id, status: "running"}]);
    expect(withParaxDb(state, db => completeJobAndEnqueueNext(db, other.run, {exit_code: 0}, {
        skill_name: "review", assignment: "Index", agent_code: "claude", execution_mode: "current",
    }))).toBeTrue();
    expect(run(0, "resume", waiting.jobs[0]!.id)).toMatchObject({active: 0, jobs: [{status: "completed"}], runs: [{status: "ok"}]});
    expect(readBatchSnapshot(state, other.job.batch_id)).toMatchObject({
        jobs: [{id: other.job.id, status: "completed"}, {skill_name: "review", status: "queued"}],
        runs: [{id: other.run.id, status: "ok", exit_code: 0}],
    });
    expect(calls().map(call => call.job)).toEqual([waiting.jobs[0]!.id]);
});

test.each([["claude", "/parax:plan"], ["codex", "$parax-plan"], ["agy", "/parax-plan"]] as const)(
    "%s receives its own main skill invocation", (agent, skill) => {
        env.SCENARIO = "gate";
        run(0, "orchestrate", "--agent", agent, "--skill", "plan");
        expect(calls()[0]).toMatchObject({tool: agent,
            instruction: `Execute only ${skill} under the existing authorizations. Never merge, force push or release.`});
    });

test.each(["linked", "managed"])("a %s checkout stays on the job and out of the project path", kind => {
    const main = repo;
    const tree = kind === "managed" ? join(state, "worktrees", "task") : join(box, "linked");
    git("worktree", "add", "-qb", "task", tree);
    repo = tree;
    const result = run(0, "orchestrate", "--mode", "guided");
    expect(result.jobs[0]).toMatchObject({worktree_path: tree, worktree_branch: "task"});
    expect(withParaxDbReadOnly(state, db => db.query("SELECT local_path FROM parax_projects WHERE slug = ?").get(slug)))
        .toEqual({local_path: kind === "managed" ? null : main});
});

test.each(["standard", "guided"])("%s queues the external review with its receipt when the last slot fills", mode => {
    const args = mode === "guided" ? ["--assignment", `parax-plan://${slug}/${key}`] : ["--skill", "review"];
    if (mode === "guided") {
        publish();
    }
    pendingSettlement(process.pid);
    withParaxDb(state, db => withTransaction(db, setMaxConcurrency(2)));
    env.SCENARIO = "wait-review";
    const result = run(0, "orchestrate", "--mode", mode, ...args);
    const job = result.jobs.at(-1)!;
    expect(job).toMatchObject({status: "queued", skill_name: "review"});
    expect(JSON.parse(job.result_summary_json!)).toMatchObject({receipt: {reviewPath: join(box, "artifact")}, stepSessionId: "claude-session"});
    expect(result.runs.filter(row => row.job_id === job.id)).toMatchObject([{run_kind: "step", status: "ok"}]);
    expect(result.active).toBe(1);
});

test("guided recovery keeps the original handoff action when the next job runs out of slots", () => {
    publish();
    withParaxDb(state, db => db.run("UPDATE parax_user_configs SET api_recovery_enabled = 0"));
    env.SCENARIO = "rate";
    const job = run(1, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    pendingSettlement(process.pid);
    expect(run(0, "resume", job.id)).toMatchObject({action: "full", jobs: [{id: job.id, status: "queued"}]});
    withParaxDb(state, db => withTransaction(db, setMaxConcurrency(2)));
    env.SCENARIO = "wait-review";
    const result = run(0, "resume", job.id);
    expect(result.jobs).toMatchObject([{id: job.id, skill_name: "implement", status: "completed"}, {skill_name: "review", status: "queued"}]);
    expect(calls()[1].input.handoff.firstStep).toBe("unit_tests");
    expect(result.action).toBe("new_session");
});

test("cold status is read only and standard runs one verified step", () => {
    expect(run(0, "status", "--json")).toEqual({active: 0, jobs: [], runs: []});
    expect(existsSync(state)).toBeFalse();
    const first = run(0, "orchestrate", "--skill", "implement", "--agent", "agy", "--assignment", "Search");
    expect(first.jobs).toMatchObject([{workflow_mode: "standard", skill_name: "implement", status: "completed"}]);
    expect(first.runs).toMatchObject([{agent_code: "agy", cli_session_id: "agy-session", status: "ok"}]);
    const args = ["status", "--batch", first.jobs[0]!.batch_id, "--json"];
    const logs = JSON.parse(first.jobs[0]!.result_summary_json!);
    const dir = join(state, "projects", slug, "logs");
    expect(logs.stdoutPath).toBe(join(dir, `${first.runs[0]!.id}.stdout.log`));
    expect(logs.stderrPath).toBe(join(dir, `${first.runs[0]!.id}.stderr.log`));
    writeFileSync(logs.stderrPath, "Private diagnostics");
    const local = run(0, ...args);
    expect(local).toEqual({...first, stderrTail: "Private diagnostics"});
    expect(local.stdoutTail).toContain("Saved");
    expect(run(0, "status", "--json")).toEqual(local);
    env.PARAX_PROJECT_SLUG = "unregistered";
    expect(run(0, ...args)).toEqual({active: 0, jobs: [], runs: []});
    expect(calls()).toHaveLength(1);
});

test("guided waits for publication and chains through a single slot to the verified PR and shipped ledger", () => {
    const pending = run(0, "orchestrate", "--mode", "guided");
    expect(pending.jobs[0]?.status).toBe("gate_pending");
    expect(run(0, "resume", pending.jobs[0]!.id).runs).toEqual([]);
    publish();
    expect(run(0, "resume", pending.jobs[0]!.batch_id).runs).toEqual([]);
    execFileSync(process.execPath, [join(root, "bin/parax-decision.ts"), "write"], {env, cwd: repo, stdio: "pipe",
        input: JSON.stringify({session: pending.jobs[0]!.batch_id, source: "user", decision: `parax-plan://${slug}/${key}`})});
    const result = run(0, "resume", pending.jobs[0]!.batch_id);
    expect(result.jobs.map(job => job.skill_name)).toEqual(["implement", "review", "qa", "ship"]);
    expect(result.jobs.every(job => job.status === "completed")).toBeTrue();
    expect(result.active).toBe(0);
    expect(result.runs.map(row => [row.run_kind, row.run_no, row.cli_session_id])).toEqual([
        ["step", 1, "claude-session"], ["step", 1, "claude-session"], ["review", 2, "codex-session"],
        ["step", 3, "claude-session"], ["step", 1, "claude-session"], ["step", 1, "claude-session"], ["step", 2, "claude-session"],
    ]);
    expect(result.runs.every(row => row.status === "ok" && row.finished_at && row.exit_code === 0)).toBeTrue();
    expect(result.runs[2]).toMatchObject({reported_model: "reported", reported_effort: "high"});
    const log = calls();
    const batches = withParaxDbReadOnly(state, db => db.query<{phase: string; run_id: string}, []>(
        "SELECT phase,run_id FROM parax_phase_tasks").all())!;
    expect(log[0].input.batches).toEqual(Object.fromEntries(batches.map(row => [row.phase, row.run_id])));
    const evidence = withParaxDbReadOnly(state, db => db.query<{id: string; log_rel_path: string}, string[]>(
        `SELECT id, log_rel_path FROM parax_test_evidence WHERE project_id=? AND branch=? AND cwd='.' AND label='unit'`)
        .get(result.jobs[0]!.project_id, branch))!;
    const verification = {testId: evidence.id, logPath: join(state, "projects", slug, evidence.log_rel_path),
        cwd: ".", command: unit.command, exitCode: 0, summary: "Title search passed; author search out of scope."};
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).evidence).toEqual(verification);
    expect(log[1].input.verification).toEqual(verification);
    expect(log[4].rules.split("\n")).toContain("QA: include the current top-level targetRevision, or null if unknown.");
    expect(log[4].rules).toContain("confirmedRepair: {runId, executionId, state:'pending', staged, unstaged, newFiles}");
    expect(log[4].rules).toContain("{runId, executionId, state:'withdrawn'}");
    expect(log[5].instruction).toContain("Never merge a PR/MR or merge into the base branch, force push or release.");
    expect(log.map(item => item.active)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(log[2].instruction).toBe(`Read the review prompt at the path below and answer its questions with evidence. Read only. No writes or commands.\n${join(box, "artifact")}`);
    expect(log[2].args).toContain('sandbox_mode="read-only"');
    expect(log[3].args.slice(-2)).toEqual(["--resume", "claude-session"]);
    expect(log.map(item => item.job)).toEqual(result.runs.map(row => row.job_id));
    const final = JSON.parse(result.jobs[3]!.result_summary_json!);
    expect(git("rev-list", "--count", "HEAD")).toBe("2");
    expect(git("ls-remote", "origin", "refs/heads/feature")).toBe(`${git("rev-parse", "HEAD")}\trefs/heads/feature`);
    expect(final).toMatchObject({url, qa: {action: "reuse", overall: "PASS", rawCurrent: false}});
    expect(readFileSync(join(box, "queries"), "utf8")).toContain('"--head","feature","--base","main"');
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([{status: "shipped"}]);
    expect(run(0, "resume", result.jobs[3]!.id).action).toBe("backfill_only");
    expect(calls()).toHaveLength(7);
    const args = ["status", "--batch", pending.jobs[0]!.batch_id, "--json"];
    expect(run(0, ...args)).toEqual({active: 0, jobs: result.jobs, runs: result.runs, stdoutTail: expect.stringContaining("Saved"), stderrTail: ""});
    withParaxDb(state, db => ensureProject(db, {slug: "other"}));
    env.PARAX_PROJECT_SLUG = "other";
    expect(run(0, ...args)).toEqual({active: 0, jobs: [], runs: []});
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='qa'").all())).toEqual([{status: "clean"}]);
});

test("a changed Ship target starts a new read-only QA run and retains the original result", () => {
    publish();
    env.SCENARIO = "stale";
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    const steps = calls().filter(call => call.input.skill === "ship");
    expect(steps.map(call => call.input.qa?.action)).toEqual([undefined, "start_readonly_run", "reuse"]);
    const old = steps[1].input.qa;
    expect(old).toMatchObject({rawCurrent: false, overall: "PASS"});
    expect(steps[2].input.qa.runId).not.toBe(old.runId);
    expect(result.jobs.at(-1)?.status).toBe("completed");
    expect(withParaxDbReadOnly(state, db => db.query("SELECT target_revision FROM parax_qa_runs WHERE owner='ship' ORDER BY rowid").all()))
        .toEqual([{target_revision: "v1"}, {target_revision: "v2"}]);
});

test("a successful native result without new evidence cannot complete a job", () => {
    env.SCENARIO = "missing";
    const result = run(1, "orchestrate", "--skill", "implement");
    expect(result.jobs[0]?.status).toBe("blocked");
    expect(result.active).toBe(0);
});

test("a failed call releases its slot when the stderr log disappears", () => {
    env.SCENARIO = "lost-stderr";
    const child = Bun.spawnSync([process.execPath, cli, "orchestrate", "--skill", "implement"], {cwd: repo, env});
    expect(child.exitCode).toBe(1);
    expect(child.stderr.toString()).toContain("ENOENT");
    const saved = run(0, "status", "--json");
    expect(saved.active).toBe(0);
    expect(saved.runs).toMatchObject([{status: "failed", exit_code: 7, finished_at: expect.any(String)}]);
});

test("stop keeps ownership registered between lookup and the stop transaction", async () => {
    const child = Bun.spawn([process.execPath, "-e", "await Bun.sleep(15000)"], {detached: true});
    try {
        const id = withParaxDb(state, db => {
            const task = createJobBatch(db, {project_id: ensureProject(db, {slug}).id, workflow_mode: "standard",
                jobs: [{skill_name: "implement", assignment: "Search", agent_code: "claude", execution_mode: "current"}]})[0]!;
            claimJobForRun(db, task.id, "queued", "step", "claude");
            return task.id;
        });
        const preload = join(box, "register.ts");
        writeFileSync(preload, `import {spyOn} from 'bun:test';
import * as store from '${root}/lib/orchestrator/runtime-store';
import {withParaxDb} from '${root}/lib/db';
const find = store.findJob;
const lookup = spyOn(store, 'findJob').mockImplementationOnce((source, id) => {
    const job = find(source, id);
    lookup.mockRestore();
    withParaxDb(source, db => store.markJobRunRunning(db, {job_id: id, run_no: 1}, JSON.stringify({pid: ${child.pid}})));
    return job;
});`);
        const output = execFileSync(process.execPath, ["--preload", preload, join(root, "lib/orchestrator/runtime-runner.ts"), "stop", id],
            {cwd: repo, env, encoding: "utf8"});
        expect(JSON.parse(output)).toMatchObject({active: 0, jobs: [{status: "blocked"}], runs: [{status: "interrupted"}]});
        expect(isProcessAlive(child.pid)).toBeFalse();
    } finally {
        child.kill();
        await child.exited;
    }
});

test("live resume only observes; stop reaps the tree and preserves logs and the worktree", async () => {
    const child = Bun.spawn([process.execPath, cli, "orchestrate", "--skill", "implement"], {cwd: repo, env: {...env, SCENARIO: "wait"}, stdout: "pipe"});
    const ready = join(box, "child");
    try {
        const until = Date.now() + 4000;
        while (!existsSync(ready) && Date.now() < until) {
            await Bun.sleep(15);
        }
        const pid = Number(readFileSync(ready, "utf8"));
        const status = run(0, "status", "--json");
        expect(status.active).toBe(1);
        const job = status.jobs[0]!;
        env.TMUX = "test";
        withParaxDb(state, db => {
            withTransaction(db, setMaxConcurrency(1));
            db.run("UPDATE parax_user_configs SET monitor_enabled=1");
        });
        writeFileSync(join(box, "tmux"), '#!/bin/sh\ntouch "$HOME/monitor"\n', {mode: 0o755});
        expect(run(0, "resume", job.id).action).toBe("observe_live");
        expect(existsSync(join(box, "monitor"))).toBeFalse();
        const stopped = run(0, "stop", job.batch_id);
        expect(stopped.jobs[0]?.status).toBe("blocked");
        expect(stopped.active).toBe(0);
        expect(stopped.runs[0]?.status).toBe("interrupted");
        expect(await child.exited).toBe(1);
        expect(isProcessAlive(pid)).toBeFalse();
        expect(existsSync(JSON.parse(job.result_summary_json!).stdoutPath)).toBeTrue();
        expect(git("rev-parse", "HEAD")).toBe(commit);
        expect(calls()).toHaveLength(1);
        expect(run(0, "resume", job.id).jobs[0]?.status).toBe("completed");
        expect(calls()[1].input.handoff.firstStep).toBe("unit_tests");
    } finally {
        if (child.exitCode === null) {
            const job = withParaxDbReadOnly(state, db => db.query<{result_summary_json: string}, []>(
                "SELECT result_summary_json FROM parax_jobs WHERE status IN ('running','blocked')").get());
            const owner = JSON.parse(job?.result_summary_json ?? "{}");
            if (owner.pid) {
                await terminateProcessTree(owner.pid, owner.processGroupId);
            }
            child.kill();
            await child.exited;
        }
        if (existsSync(ready)) {
            const pid = Number(readFileSync(ready, "utf8"));
            if (isProcessAlive(pid)) {
                process.kill(pid, "SIGKILL");
            }
        }
    }
}, 12000);

test("resume never approves a draft, even if the worker supplies an approval", () => {
    env.SCENARIO = "gate";
    const job = run(0, "orchestrate").jobs[0]!;
    expect(job.status).toBe("gate_pending");
    appendEvent(state, slug, createDecision({source: "user", scope: "branch", branch: "other", session: job.id, decision: "Approve gate 1"}, {}));
    expect(run(0, "resume", job.id).action).toBe("gate_pending");
    expect(calls()).toHaveLength(1);
    writeFileSync(join(box, "draft"), "# Plan: Revised\n");
    const changed = run(0, "resume", job.id).jobs[0]!;
    expect(JSON.parse(changed.result_summary_json!).receipt.checkpoint).toMatchObject({version: 2, approvedVersion: null});
    expect(calls()).toHaveLength(1);
});

test.each(["plan-case-review", "plan-eng-review"])("%s resumes the original published batch until delivery checks pass", phase => {
    const planId = publish();
    const runId = withParaxDbReadOnly(state, db => db.query<{run_id: string}, string[]>(
        "SELECT run_id FROM parax_phase_tasks WHERE phase=?").get(phase)!.run_id);
    const checkpoint = {kind: "phase", phase, planId, runId};
    env.PHASE = JSON.stringify(checkpoint);
    const [job] = run(1, "orchestrate", "--skill", phase, "--assignment", `parax-plan://${slug}/${key}`).jobs;
    expect(job!.status).toBe("blocked");
    git("commit", "--allow-empty", "-qm", "Later work");
    if (phase === "plan-case-review") {
        env.PUBLISHED_AT = git("rev-parse", "HEAD");
        expect(run(1, "resume", job!.id).jobs[0]?.status).toBe("blocked");
        env.PUBLISHED_AT = commit;
    }
    const resumed = run(0, "resume", job!.id);
    expect(resumed.jobs[0]?.status).toBe("completed");
    expect(calls()[1].input.checkpoint).toEqual(checkpoint);
    expect(JSON.parse(resumed.jobs[0]!.result_summary_json!).receipt.checkpoint).toMatchObject({...checkpoint, readBack: true});
});

test("a design batch without readback resumes delivery without publishing again", () => {
    const planId = publish();
    const plan = `parax-plan://${slug}/${key}`;
    const phase = "plan-design-review";
    const runId = execFileSync(process.execPath, [join(root, "bin/parax-phase-tasks.ts"), "publish", phase, plan, plan],
        {cwd: repo, env, encoding: "utf8"}).trim().split("=")[1];
    const checkpoint = {kind: "phase", phase, planId, runId};
    const id = interrupted(phase, {checkpoint});
    env.DESIGN = JSON.stringify({checkpoint: {...checkpoint, readBack: true}});
    expect(run(0, "resume", id)).toMatchObject({action: "resume_native", jobs: [{status: "completed"}]});
    expect(calls()[0].input.checkpoint).toEqual(checkpoint);
});

test("a published phase batch is backfilled without another agent", () => {
    const planId = publish();
    const runId = withParaxDbReadOnly(state, db => db.query<{run_id: string}, []>("SELECT run_id FROM parax_phase_tasks WHERE phase='plan-review'").get()!.run_id);
    const id = interrupted("plan-review", {checkpoint: {kind: "phase", planId, phase: "plan-review", runId}});
    expect(run(0, "resume", id).action).toBe("backfill_only");
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test.each(["commit", "push", "pr", "ledger"])("resume backfills %s without replaying delivery", kind => {
    const id = interrupted("ship", {checkpoint: {kind, commit, remote: "origin"}, ...delivery, ledger});
    const result = run(0, "resume", id);
    expect(result.action).toBe("backfill_only");
    expect(result.runs).toHaveLength(1);
    const saved = JSON.parse(result.jobs[0]!.result_summary_json!);
    expect(saved.evidence.commit).toBe(commit);
    expect(saved.url).toBe(url);
    expect(saved.qa.action).toBe("exempt_no_run");
    expect(withParaxDbReadOnly(state, db => db.query(`SELECT status, details_json->>'qa_run_id' AS id,
        details_json->>'qa_result' AS result, details_json->>'qa_unverified' AS unverified FROM parax_reviews WHERE kind='ship'`).all()))
        .toEqual([{status: "shipped", id: "none", result: "NOT_APPLICABLE", unverified: 0}]);
    expect(result.jobs[0]?.status).toBe("completed");
    expect(git("ls-remote", "origin", "refs/heads/feature")).toBe(`${commit}\trefs/heads/feature`);
    expect(git("rev-list", "--count", "HEAD")).toBe("1");
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test.each(["wrong", "offline"])("PR response %s never writes shipped", scenario => {
    env.SCENARIO = scenario;
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin"}, ...delivery, ledger});
    expect(run(1, "resume", id).jobs[0]?.status).toBe("blocked");
    expect(withParaxDbReadOnly(state, db => db.query("SELECT * FROM parax_reviews").all())).toEqual([]);
});

test.each(["valid", "expired"])("main thread %s uses exact native resume or an evidence handoff", scenario => {
    env.SCENARIO = scenario;
    const id = interrupted("implement", {checkpoint: unit});
    const result = run(0, "resume", id);
    expect(calls()[0].args.slice(-2)).toEqual(["--resume", "exact-session"]);
    expect(result.jobs[0]?.status).toBe("completed");
    if (scenario === "expired") {
        expect(result.action).toBe("new_session");
        expect(calls()[1].input.handoff).toMatchObject({goal: "Search", firstStep: "unit_tests", worktree: {commit}});
        expect(result.runs.map(item => item.status)).toEqual(["interrupted", "failed", "ok"]);
    } else {
        expect(result.action).toBe("resume_native");
        expect(result.runs[1]?.cli_session_id).toBe("exact-session");
    }
});

test("native resume verifies the saved main session even when the last run reported another ID", () => {
    const id = interrupted("implement", {checkpoint: unit});
    withParaxDb(state, db => db.run(`UPDATE parax_jobs SET result_summary_json = json_set(result_summary_json,
        '$.stepSessionId', 'saved-session') WHERE id = ?`, [id]));
    const result = run(0, "resume", id);
    expect(result).toMatchObject({action: "resume_native", jobs: [{status: "completed"}]});
    expect(calls().map(call => call.args.slice(-2))).toEqual([["--resume", "saved-session"]]);
});

test("native resume reports a full slot without starting a new session", () => {
    const id = interrupted("implement", {checkpoint: unit});
    pendingSettlement(process.pid);
    const result = run(0, "resume", id);
    expect(result).toMatchObject({action: "full", active: 1, jobs: [{status: "queued"}], runs: [{status: "interrupted"}]});
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).receipt).toEqual({checkpoint: unit});
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test("native resume leaves a competing receipt intact when the job changes during PR lookup", () => {
    env.SCENARIO = "claim-changed";
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin"}, ...delivery, ledger});
    expect(run(0, "resume", id)).toMatchObject({action: "conflict", active: 0,
        jobs: [{result_summary_json: "{}"}], runs: [{status: "interrupted"}]});
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test("native resume preserves the startup error and releases the failed slot", () => {
    const id = interrupted("implement", {checkpoint: unit});
    const project = join(state, "projects", slug);
    mkdirSync(project, {recursive: true});
    const logs = join(project, "logs");
    writeFileSync(logs, "Not a directory");
    const result = run(1, "resume", id);
    expect(result).toMatchObject({action: "blocked", active: 0, jobs: [{status: "blocked"}],
        runs: [{status: "interrupted"}, {status: "failed", exit_code: null}]});
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).reason).toContain(logs);
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

/**
 * 建立由自动驾驶父任务验收回执的交付步骤
 * @param summary 交付步骤的初始上下文
 */
function managedShip(summary: object) {
    const {id, step} = withParaxDb(state, db => {
        const base = {assignment: "Search", agent_code: "claude", execution_mode: "current", worktree_branch: branch, worktree_path: repo} as const;
        const [parent, child] = createJobBatch(db, {project_id: ensureProject(db, {slug}).id, workflow_mode: "autopilot",
            jobs: [{...base, skill_name: "plan"}, {...base, skill_name: "ship", result_summary_json: JSON.stringify(summary)}]});
        replaceJobSummary(db, parent!, JSON.stringify({step: child!.id, pending: ["ship"], lane: "single",
            reviews: [], prunedReviews: [], assumptions: [], audit: []}));
        return {id: parent!.id, step: child!.id};
    });
    applyAutopilot(state, id, {type: "start", rawPrompt: "Search"});
    applyAutopilot(state, id, {type: "approve", gate: "autoplan_final_approve", gateVersion: 1, reason: "Reviewed"});
    return {id, step};
}

test.each(["running", "blocked"])("a resumed %s Ship step returns a rejected receipt to its parent before recording the run", status => {
    const receipt = {checkpoint: {kind: "push", commit, remote: "origin"}, platform: "github", base: "main", ledger};
    const {id, step} = managedShip({receipt});
    withParaxDb(state, db => {
        const claim = claimJobForRun(db, step, "queued", "step", "claude");
        if (claim.status !== "claimed") {
            throw new Error(claim.status);
        }
        finishJobRun(db, claim.run, {status: "interrupted", exit_code: null, cli_session_id: "exact-session"});
        if (status === "blocked") {
            transitionJobStatus(db, step, "running", "blocked");
        }
    });
    const result = run(1, "resume", id);
    const parent = JSON.parse(result.jobs[0]!.result_summary_json!);
    expect(parent.reason).toBe("Missing verified PR or disclosure");
    expect(parent.lastRun).toBeUndefined();
    expect(result.runs).toMatchObject([{status: "interrupted"}, {status: "failed", exit_code: 0}]);
    expect(calls().map(call => call.session)).toEqual(["exact-session"]);
});

test("Ship recovery after finalized QA leaves a rejected PR receipt out of the parent ledger", () => {
    publish();
    const {id} = managedShip({planPath: `parax-plan://${slug}/${key}`});
    env.SCENARIO = "lost-qa";
    const stopped = run(1, "resume", id);
    expect(JSON.parse(stopped.jobs[1]!.result_summary_json!).receipt.checkpoint.kind).toBe("qa");
    delete env.SCENARIO;
    const result = run(1, "resume", id);
    expect(JSON.parse(result.jobs[0]!.result_summary_json!)).toMatchObject({
        reason: "Missing verified PR or disclosure", lastRun: stopped.runs[0]!.id,
    });
    expect(result.runs).toMatchObject([{status: "failed", exit_code: 1}, {status: "failed", exit_code: 0}]);
    expect(calls()[1].input.qa.action).toBe("reuse");
});

test("native resume reports a pending human gate after releasing the slot", () => {
    env.SCENARIO = "wait-gate";
    const id = interrupted("implement", {checkpoint: unit});
    const result = run(0, "resume", id);
    expect(calls()[0].args.slice(-2)).toEqual(["--resume", "exact-session"]);
    expect(result).toMatchObject({action: "gate_pending", active: 0, jobs: [{status: "gate_pending"}],
        runs: [{status: "interrupted"}, {status: "interrupted"}]});
});

test("a mandatory review thread failure stays blocked without fallback", () => {
    env.SCENARIO = "expired";
    writeFileSync(join(box, "artifact"), "Review material");
    const id = interrupted("implement", {checkpoint: unit, reviewPath: join(box, "artifact"), requireSameThread: true}, "review");
    expect(run(1, "resume", id).jobs[0]?.status).toBe("blocked");
    expect(calls()).toHaveLength(1);
    expect(calls()[0].tool).toBe("codex");
    expect(calls()[0].args.join(" ")).toContain("exec resume exact-session");
});

test("an unrelated assignment cannot inherit a previous guided approval", () => {
    publish();
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", "New unrelated work");
    expect(result.jobs[0]?.status).toBe("gate_pending");
    expect(result.runs).toEqual([]);
});

test("the latest engineering result controls guided admission", () => {
    publish();
    execFileSync(process.execPath, [join(root, "bin/parax-review-log.ts"), "write"], {cwd: repo, env, stdio: "pipe",
        input: JSON.stringify({type: "plan-eng-review", plan: key, via: "autoplan", mode: "FULL_REVIEW", status: "issues_open",
            unresolved: 1, issues_found: 1, critical_gaps: 0})});
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    expect(result.jobs).toMatchObject([{skill_name: "implement", status: "gate_pending"}]);
    expect(result.runs).toEqual([]);
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test("a worker waiting on a human gate releases its slot and draft edits invalidate the old answer", () => {
    env.SCENARIO = "wait-gate";
    const result = run(0, "orchestrate");
    expect(result.jobs[0]?.status).toBe("gate_pending");
    expect(result.active).toBe(0);
    expect(result.runs[0]?.status).toBe("interrupted");
    writeFileSync(join(box, "draft"), "# Plan: Second version\n");
    const saved = run(0, "resume", result.jobs[0]!.id).jobs[0]!;
    expect(JSON.parse(saved.result_summary_json!).receipt.checkpoint).toMatchObject({version: 2, approvedVersion: null});
});

test("a failed delivery readback retains the URL but never records shipped", () => {
    env.SCENARIO = "old-body";
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin"}, ...delivery, ledger});
    const result = run(1, "resume", id);
    expect(result.jobs[0]?.status).toBe("blocked");
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).url).toBe(url);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT * FROM parax_reviews").all())).toEqual([]);
});

test("a stopped guided job releases its dead process before waiting for publication", () => {
    const id = withParaxDb(state, db => {
        const row = createJobBatch(db, {project_id: ensureProject(db, {slug}).id, workflow_mode: "guided", jobs: [{skill_name: "implement",
            assignment: "Search", agent_code: "claude", execution_mode: "current", worktree_branch: branch, worktree_path: repo}]})[0]!;
        const claim = claimJobForRun(db, row.id, "queued", "step", "claude");
        if (claim.status !== "claimed") {
            throw new Error(claim.status);
        }
        markJobRunRunning(db, claim.run, JSON.stringify({pid: 2147483647, receipt: {checkpoint: unit}}));
        return row.id;
    });
    const result = run(0, "resume", id);
    expect(result.active).toBe(0);
    expect(result.jobs[0]?.status).toBe("gate_pending");
    expect(result.runs[0]?.status).toBe("interrupted");
});

test("an expired main session after review continues with the verified external log", () => {
    publish();
    env.SCENARIO = "expire-review";
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    const steps = calls().filter(item => item.input.skill === "review");
    expect(steps[2].input.handoff.firstStep).toBe("consume_review");
    expect(steps[2].input.reviewLog).toBe(steps[1].input.reviewLog);
    expect(result.runs.filter(row => row.run_kind === "review")).toHaveLength(1);
    expect(result.jobs.at(-1)?.status).toBe("completed");
});

for (const stage of ["settlement", "backfill"]) {
    test.each([["missing", undefined], ["blank", " \t "], ["non-string", 42]] as const)(
        `guided ${stage} blocks a %s verification summary before Review`, (kind, verificationSummary) => {
            publish();
            env.UNIT_RECEIPT = JSON.stringify({checkpoint: unit, verificationSummary});
            if (stage === "backfill") {
                env.SCENARIO = "lost-implement";
            }
            let result = run(1, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
            if (stage === "backfill") {
                result = run(1, "resume", result.jobs[0]!.id);
                expect(result.action).toBe("blocked");
            }
            expect(result.jobs.map(job => [job.skill_name, job.status])).toEqual([["implement", "blocked"]]);
            const saved = JSON.parse(result.jobs[0]!.result_summary_json!);
            expect(saved.reason).toBe("Missing implementation verification summary");
            expect(saved.evidence).toBeUndefined();
            expect(Object.hasOwn(saved.receipt, "verificationSummary")).toBe(kind !== "missing");
            expect(calls().map(item => item.input.skill)).toEqual(["implement"]);
        });
}

test.each(["default root", "web"])("guided rejects api evidence for checkpoint directory %s", cwd => {
    publish();
    mkdirSync(join(repo, "api"));
    env.UNIT_DIR = "api";
    const checkpoint = cwd === "default root" ? unit : {...unit, cwd};
    env.UNIT_RECEIPT = JSON.stringify({checkpoint, verificationSummary: "Search passed in api."});
    const {jobs} = run(1, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    expect(jobs.map(job => [job.skill_name, job.status])).toEqual([["implement", "blocked"]]);
    expect(JSON.parse(jobs[0]!.result_summary_json!).reason).toBe("Missing current unit test evidence");
    expect(calls().map(call => call.input.skill)).toEqual(["implement"]);
});

test.each(["settlement", "backfill"])("guided %s hands the api directory and original summary to Review", stage => {
    publish();
    mkdirSync(join(repo, "api"));
    env.UNIT_DIR = "api";
    const verificationSummary = "  Title search passed in api.  ";
    env.UNIT_RECEIPT = JSON.stringify({checkpoint: {...unit, cwd: "api"}, verificationSummary});
    const lost = stage === "backfill";
    if (lost) {
        env.SCENARIO = "lost-implement";
    }
    const first = run(lost ? 1 : 0, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    const result = lost ? run(0, "resume", first.jobs[0]!.id) : first;
    expect(result.jobs[0]!.status).toBe("completed");
    const log = calls();
    expect(log.filter(call => call.input.skill === "implement")).toHaveLength(1);
    expect(log[1].input).toMatchObject({skill: "review", verification: {cwd: "api", summary: verificationSummary,
        testId: JSON.parse(result.jobs[0]!.result_summary_json!).evidence.testId}});
});

test("a completed guided implementation interrupted before settlement backfills and continues exactly once", () => {
    publish();
    env.SCENARIO = "lost-implement";
    const job = run(1, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    const result = run(0, "resume", job.id);
    expect(result.jobs.map(row => row.skill_name)).toEqual(["implement", "review", "qa", "ship"]);
    expect(result.jobs.every(row => row.status === "completed")).toBeTrue();
    expect(calls().filter(item => item.input.skill === "implement")).toHaveLength(1);
    expect(calls()[1].input.verification).toMatchObject({testId: JSON.parse(result.jobs[0]!.result_summary_json!).evidence.testId,
        cwd: ".", command: unit.command, exitCode: 0, summary: "Title search passed; author search out of scope."});
});

test("the same QA receipt cannot be submitted again for a permanently unknown target", () => {
    publish();
    env.SCENARIO = "no-version";
    const result = run(1, "orchestrate", "--skill", "ship", "--assignment", `parax-plan://${slug}/${key}`);
    expect(result.jobs[0]?.status).toBe("blocked");
    expect(result.active).toBe(0);
    expect(result.runs).toHaveLength(1);
});

test("a mandatory review thread stays on its original agent and ID across mismatches", () => {
    writeFileSync(join(box, "artifact"), "Material for an external review");
    env.SCENARIO = "mismatch";
    const id = interrupted("implement", {checkpoint: unit, reviewPath: join(box, "artifact"), requireSameThread: true}, "review");
    for (let i = 0; i < 2; i++) {
        expect(run(1, "resume", id).jobs[0]?.status).toBe("blocked");
    }
    expect(calls().map(call => [call.tool, call.session])).toEqual([["codex", "exact-session"], ["codex", "exact-session"]]);
    expect(run(0, "status", "--json").runs.slice(1).map(row => row.cli_session_id)).toEqual(["wrong-session", "wrong-session"]);
});

test("disabled external reviews stay disabled after resume", () => {
    publish();
    withParaxDb(state, db => db.run("UPDATE parax_user_configs SET external_reviews='disabled'"));
    const job = run(1, "orchestrate", "--skill", "review").jobs[0]!;
    expect(run(1, "resume", job.id).jobs[0]?.status).toBe("blocked");
    expect(calls()).toHaveLength(1);
});

test("a disabled review stops before external route resolution", () => {
    const reviewPath = join(box, "artifact");
    writeFileSync(reviewPath, "Review material");
    const id = interrupted("review", {reviewPath});
    withParaxDb(state, db => {
        withTransaction(db, setMaxConcurrency(1));
        db.run("UPDATE parax_user_configs SET external_reviews='disabled'");
    });
    const preload = join(box, "route.js");
    writeFileSync(preload, `import {mock} from "bun:test";
mock.module("${root}/lib/agents/routes.ts", () => ({resolveExternalRoute() {
    throw new Error("Unexpected route lookup");
}}));`);
    const result = Bun.spawnSync([process.execPath, "--preload", preload, join(root, "lib/orchestrator/runtime-runner.ts"), "resume", id], {env, cwd: repo});
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).not.toContain("Unexpected route lookup");
    expect(JSON.parse(JSON.parse(result.stdout.toString()).jobs[0].result_summary_json).reason).toBe("External review unavailable");
});

test("a missing design batch keeps a UI plan pending", () => {
    publish(true);
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    expect(result.jobs[0]?.status).toBe("gate_pending");
    expect(result.runs).toHaveLength(0);
});

test("a single transient failure releases the slot before resuming", () => {
    env.SCENARIO = "rate";
    const result = run(0, "orchestrate", "--skill", "implement");
    expect(result.runs.map(row => row.status)).toEqual(["rate_limited", "ok"]);
    expect(calls().map(call => call.active)).toEqual([1, 1]);
    expect(result.active).toBe(0);
});

test("an older unit receipt triggers fresh tests before the new implementation completes", () => {
    const previous = run(0, "orchestrate", "--skill", "implement");
    const id = interrupted("implement", {checkpoint: unit});
    const result = run(0, "resume", id);
    expect(result).toMatchObject({action: "resume_native", jobs: [{status: "completed"}]});
    expect(calls().map(call => call.session)).toEqual(["claude-session", "exact-session"]);
    const first = JSON.parse(previous.jobs[0]!.result_summary_json!).evidence.testId;
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).evidence.testId).not.toBe(first);
});

test("Ship resumes a finalized QA failure with open issues only after disclosure approval", () => {
    publish();
    env.SCENARIO = "ship-fail";
    const job = run(1, "orchestrate", "--skill", "ship", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    const {runId} = JSON.parse(job.result_summary_json!).qa;
    expect(run(1, "resume", job.id).action).toBe("blocked");
    execFileSync(process.execPath, [join(root, "bin/parax-decision.ts"), "write"], {env, cwd: repo, stdio: "pipe",
        input: JSON.stringify({session: job.id, source: "user", decision: `Disclose QA failure ${runId}`})});
    const other = pendingSettlement(process.pid);
    expect(run(0, "resume", job.id)).toMatchObject({action: "full", jobs: [{status: "queued"}]});
    withParaxDb(state, db => finishJobRun(db, other.run, {status: "ok", exit_code: 0}));
    const result = run(0, "resume", job.id);
    expect(result.action).toBe("backfill_only");
    expect(result.jobs[0]?.status).toBe("completed");
    expect(calls().map(call => call.input.qa?.runId)).toEqual([undefined, runId]);
    const record = withParaxDbReadOnly(state, db => db.query<{details_json: string}, []>("SELECT details_json FROM parax_reviews WHERE kind='ship'").get());
    expect(JSON.parse(record!.details_json)).toMatchObject({qa_run_id: runId, qa_result: "FAIL"});
});

test("Ship rechecks a repair without requesting disclosure of the stale QA failure", () => {
    publish();
    env.SCENARIO = "ship-fail";
    const job = run(1, "orchestrate", "--skill", "ship", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    const {runId} = JSON.parse(job.result_summary_json!).qa;
    writeFileSync(join(repo, "search.ts"), "export const search = (books, title) => books.filter(book => book === title);");
    git("add", "search.ts");
    git("commit", "-qm", "Fix missing search result");
    env.SCENARIO = "stale";
    expect(run(0, "resume", job.id).jobs[0]?.status).toBe("completed");
    expect(calls().slice(1).map(call => call.input.qa)).toMatchObject([
        {action: "start_readonly_run", runId, overall: "FAIL"}, {action: "reuse", overall: "PASS"},
    ]);
});

test("a Ship-selected Plan preserves the disclosed unverified checks in the ledger", () => {
    publish();
    env.SCENARIO = "unverified";
    const result = run(0, "orchestrate", "--skill", "ship", "--assignment", "Search");
    const saved = JSON.parse(result.jobs[0]!.result_summary_json!);
    expect(saved.qa).toMatchObject({action: "reuse", overall: "UNVERIFIED"});
    expect(saved.planPath).toBe(`parax-plan://${slug}/${key}`);
    const record = withParaxDbReadOnly(state, db => db.query<{details_json: string}, []>("SELECT details_json FROM parax_reviews WHERE kind='ship'").get());
    expect(JSON.parse(record!.details_json)).toMatchObject({qa_result: "UNVERIFIED", qa_unverified: 1, plan: key});
});

test("an unrelated published Plan does not complete the requested Plan", () => {
    env.SCENARIO = "wrong-plan";
    expect(run(1, "orchestrate", "--skill", "plan").jobs[0]?.status).toBe("blocked");
});

test("design review accepts explicit no-UI completion and rejects absent or fabricated phase evidence", () => {
    env.DESIGN = JSON.stringify({ui: false});
    expect(run(0, "orchestrate", "--skill", "plan-design-review").jobs[0]?.status).toBe("completed");
    for (const receipt of [{}, {ui: false, checkpoint: {kind: "phase", phase: "plan-design-review", planId: "missing", runId: "fake"}}]) {
        env.DESIGN = JSON.stringify(receipt);
        const result = run(1, "orchestrate", "--skill", "plan-design-review");
        expect(JSON.parse(result.jobs[0]!.result_summary_json!).reason).toBe("Missing published phase batch");
    }
});

test.each(["qa-dirty", "qa-stale"])("a noncurrent QA PASS blocks Ship even on ledger backfill: %s", scenario => {
    publish();
    env.SCENARIO = scenario;
    const result = run(1, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    const job = result.jobs.at(-1)!;
    expect(job).toMatchObject({skill_name: "qa", status: "blocked"});
    expect(JSON.parse(job.result_summary_json!).evidence.overall).toBe("PASS");
    expect(run(1, "resume", job.id).jobs.at(-1)).toMatchObject({id: job.id, status: "blocked"});
    expect(withParaxDbReadOnly(state, db => db.query("SELECT kind FROM parax_reviews WHERE kind IN ('qa','ship')").all())).toEqual([{kind: "qa"}]);
});

test("the selected Plan and job IDs reach the worker and its phase checkpoint verifies", () => {
    const planId = publish();
    const plan = `parax-plan://${slug}/${key}`;
    const runId = withParaxDbReadOnly(state, db => db.query<{run_id: string}, []>("SELECT run_id FROM parax_phase_tasks WHERE phase='plan-review'").get()!.run_id);
    env.PHASE = JSON.stringify({kind: "phase", phase: "plan-review", runId});
    const [job] = run(0, "orchestrate", "--skill", "plan-review", "--assignment", plan).jobs;
    expect(calls()[0].input).toMatchObject({jobId: job!.id, plan, planId});
    expect(JSON.parse(job!.result_summary_json!).receipt.checkpoint.planId).toBe(planId);
    expect(job!.status).toBe("completed");
});

test("a reused unchanged published phase is valid in normal execution", () => {
    const planId = publish();
    const runId = withParaxDbReadOnly(state, db => db.query<{run_id: string}, []>("SELECT run_id FROM parax_phase_tasks WHERE phase='plan-review'").get()!.run_id);
    env.PHASE = JSON.stringify({kind: "phase", phase: "plan-review", planId, runId});
    expect(run(0, "orchestrate", "--skill", "plan-review").jobs[0]?.status).toBe("completed");
});

test.each(["dirty", "drift"])("a tested working copy is accepted only while its actual changes match: %s", scenario => {
    env.SCENARIO = scenario;
    const changed = scenario === "drift";
    const result = run(changed ? 1 : 0, "orchestrate", "--skill", "implement");
    expect(result.jobs[0]?.status).toBe(changed ? "blocked" : "completed");
    if (changed) {
        const resumed = run(1, "resume", result.jobs[0]!.id);
        expect(JSON.parse(resumed.jobs[0]!.result_summary_json!).reason).toBe("Work changed after unit tests");
        expect(calls()).toHaveLength(1);
    }
});

test.each([".", "api", "root with an older api result"])("patch recovery after tests in %s", scenario => {
    const cwd = scenario === "api" ? "api" : ".";
    const prior = scenario === "root with an older api result";
    const api = join(repo, "api");
    mkdirSync(api);
    if (prior) {
        writeFileSync(join(api, "books.txt"), "Title");
        writeFileSync(join(api, "search.test.ts"), 'import {test,expect} from "bun:test"; test("book",async()=>expect(await Bun.file("books.txt").text()).toBe("Title"));');
        git("add", "api/books.txt", "api/search.test.ts");
        git("commit", "-qm", "Initial search test");
        execFileSync(process.execPath, [join(root, "bin/parax-evidence.ts"), "run", "--label", "unit", "--", "bun", "test", "search.test.ts"],
            {cwd: api, env, stdio: "pipe"});
    }
    env.UNIT_DIR = "api";
    env.UNIT_RECEIPT = JSON.stringify({checkpoint: {...unit, cwd: "api"}, verificationSummary: "Title search passed."});
    env.SCENARIO = "lost-patch";
    if (cwd === ".") {
        env.TEST_AT_ROOT = "1";
    }
    const job = run(1, "orchestrate", "--skill", "implement").jobs[0]!;
    expect(JSON.parse(job.result_summary_json!).receipt.testedPatch).toBe(join(box, "tested"));
    expect(withParaxDbReadOnly(state, db => db.query("SELECT cwd, exit_code FROM parax_test_evidence ORDER BY rowid").all()))
        .toEqual([...prior ? [{cwd: "api", exit_code: 0}] : [], {cwd, exit_code: 0}]);
    delete env.SCENARIO;
    const result = run(0, "resume", job.id);
    expect(result.jobs[0]?.status).toBe("completed");
    expect(JSON.parse(result.jobs[0]!.result_summary_json!).evidence.cwd).toBe("api");
    if (cwd === ".") {
        expect(result.action).toBe("new_session");
        expect(calls()[1].input.handoff).toMatchObject({firstStep: "unit_tests",
            evidence: {cwd: "api", label: "unit", command: unit.command}});
    } else {
        expect(result.action).toBe("backfill_only");
        expect(calls()).toHaveLength(1);
    }
});

test.each(["lost-implement", "gate"])("guided resume with an invalid CASE honors the receipt after %s", scenario => {
    publish();
    env.SCENARIO = scenario;
    const gated = scenario === "gate";
    const job = run(gated ? 0 : 1, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    withParaxDb(state, db => db.run("UPDATE parax_cases SET content='broken'"));
    const result = run(gated ? 0 : 1, "resume", job.id);
    const status = gated ? "gate_pending" : "blocked";
    expect(result.action).toBe(status);
    expect(result.jobs[0]?.status).toBe(status);
    if (!gated) {
        expect(JSON.parse(result.jobs[0]!.result_summary_json!).reason).toBe("INVALID_CASE: No `### S<n>:` scenario blocks found");
    }
    expect(calls()).toHaveLength(1);
});

test("an updated CASE invalidates a locked guided handoff", () => {
    publish();
    env.SCENARIO = "lost-implement";
    const job = run(1, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    withParaxDb(state, db => db.run("UPDATE parax_cases SET content=replace(content, 'title', 'author'),updated_at=?", [new Date().toISOString()]));
    const result = run(0, "resume", job.id);
    expect(result.jobs[0]?.status).toBe("gate_pending");
    expect(calls()).toHaveLength(1);
});

test("an unapproved branch change blocks resumed review before any child starts", () => {
    writeFileSync(join(box, "artifact"), "Review material");
    const id = interrupted("implement", {checkpoint: unit, reviewPath: join(box, "artifact"), requireSameThread: true}, "review");
    withParaxDb(state, db => db.run("UPDATE parax_jobs SET worktree_branch='other' WHERE id=?", [id]));
    expect(run(1, "resume", id).jobs[0]?.status).toBe("blocked");
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test("ordinary QA recovery checks the current Plan CASE selection", () => {
    publish();
    env.SCENARIO = "lost-qa";
    const job = run(1, "orchestrate", "--skill", "qa", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    withParaxDb(state, db => db.run("DELETE FROM parax_cases"));
    const resumed = run(1, "resume", job.id);
    expect(resumed.jobs[0]?.status).toBe("blocked");
    expect(JSON.parse(resumed.jobs[0]!.result_summary_json!).evidence.overall).toBe("PASS");
    expect(calls()).toHaveLength(1);
});

test("a committed QA repair after GREEN returns to Review with its historical dirty result intact", () => {
    publish();
    env.SCENARIO = "qa-repair";
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    expect(result.jobs.map(job => job.skill_name)).toEqual(["implement", "review", "qa", "review", "qa", "ship"]);
    expect(withParaxDbReadOnly(state, db => db.query(`SELECT q.source_dirty, r.details_json->>'current' AS is_current
        FROM parax_reviews r JOIN parax_qa_runs q ON q.id=r.details_json->>'run_id' WHERE r.kind='qa' ORDER BY r.rowid`).all()))
        .toEqual([{source_dirty: 1, is_current: 0}, {source_dirty: 0, is_current: 0}]);
});

test("QA setup before initialization returns to review and each run gets one ledger entry", () => {
    publish();
    env.SCENARIO = "qa-setup";
    const result = run(0, "orchestrate", "--mode", "guided", "--assignment", `parax-plan://${slug}/${key}`);
    expect(result.jobs.map(job => job.skill_name)).toEqual(["implement", "review", "qa", "review", "qa", "ship"]);
    const ids = result.jobs.filter(job => job.skill_name === "qa").map(job => JSON.parse(job.result_summary_json!).evidence.runId);
    expect(ids[0]).not.toBe(ids[1]);
    expect(withParaxDbReadOnly(state, db => db.query(`SELECT status, details_json->>'run_id' AS id FROM parax_reviews
        WHERE kind='qa' ORDER BY rowid`).all())).toEqual(ids.map(id => ({status: "clean", id})));
});

test("a fork delivery looks up the original target and checks the actual source", () => {
    env.SCENARIO = "fork";
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin"}, ...delivery,
        targetRepo: "example.test/team/app", sourceRepo: "example.test/test/app", ledger});
    const result = run(0, "resume", id);
    expect(result.action).toBe("backfill_only");
    expect(result.jobs[0]?.status).toBe("completed");
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test.each(["example.test/other/app", "example.test/test/other"])("a fork from %s cannot satisfy the open PR lookup", sourceRepo => {
    env.SCENARIO = "fork";
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin", url}, ...delivery,
        targetRepo: "example.test/team/app", sourceRepo, ledger});
    const job = run(1, "resume", id).jobs[0]!;
    expect(job.status).toBe("blocked");
    expect(JSON.parse(job.result_summary_json!).reason).toBe("Missing existing open PR");
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all())).toEqual([]);
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test("a replacement draft at a different path needs its own approval even with identical text", () => {
    env.SCENARIO = "gate";
    const {id} = run(0, "orchestrate").jobs[0]!;
    execFileSync(process.execPath, [join(root, "bin/parax-decision.ts"), "write"], {env, cwd: repo, stdio: "pipe",
        input: JSON.stringify({session: id, source: "user", decision: "Approve gate 1"})});
    const job = run(0, "resume", id).jobs[0]!;
    expect(JSON.parse(job.result_summary_json!).receipt.checkpoint).toMatchObject({draftPath: join(box, "replacement"),
        version: 2, approvedVersion: null, draft: "# Plan: Search\n"});
    expect(run(0, "resume", id).action).toBe("gate_pending");
    expect(calls()).toHaveLength(2);
});

test("a later review for another Plan does not hide a consumed external review", () => {
    publish();
    const other = "app--feature-plan-20261010-123100.md";
    seedPlan(join(state, "projects", slug), other, "# Plan: Other\n", branch);
    env.SCENARIO = "consumed-review";
    const [job] = run(1, "orchestrate", "--skill", "review", "--assignment", `parax-plan://${slug}/${key}`).jobs;
    execFileSync(process.execPath, [join(root, "bin/parax-review-log.ts"), "write"], {cwd: repo, env, stdio: "pipe",
        input: JSON.stringify({type: "review", status: "clean", plan: other, issues_found: 0, critical: 0, informational: 0, quality_score: 10})});
    const resumed = run(0, "resume", job!.id);
    expect(resumed.action).toBe("backfill_only");
    expect(JSON.parse(resumed.jobs[0]!.result_summary_json!).evidence.reviewId).toBe(withParaxDbReadOnly(state, db =>
        db.query<{id: string}, string[]>("SELECT id FROM parax_reviews WHERE kind='review' AND details_json->>'plan'=?").get(key)!.id));
    expect(calls()).toHaveLength(3);
});

test("a failed step requesting another review does not reuse the previous answer", () => {
    publish();
    env.SCENARIO = "second-review";
    const stopped = run(1, "orchestrate", "--skill", "review");
    delete env.SCENARIO;
    const resumed = run(0, "resume", stopped.jobs[0]!.id);
    expect(resumed.runs.slice(stopped.runs.length).map(row => row.run_kind)).toEqual(["review", "step"]);
    expect(calls().at(-2).instruction).toEndWith(join(box, "second"));
});

test.each(["pending-review", "consumed-review"])("resume distinguishes the latest external log from an earlier clean row: %s", scenario => {
    publish();
    env.SCENARIO = scenario;
    const job = run(1, "orchestrate", "--skill", "review").jobs[0]!;
    const {reviewLog} = JSON.parse(job.result_summary_json!);
    const before = calls().length;
    expect(readFileSync(reviewLog, "utf8")).toContain("External findings");
    delete env.SCENARIO;
    const result = run(0, "resume", job.id);
    expect(result.jobs[0]?.status).toBe("completed");
    if (scenario === "pending-review") {
        expect(calls().slice(before)).toMatchObject([{external: false, input: {reviewLog}}]);
    } else {
        expect(result.action).toBe("backfill_only");
        expect(calls()).toHaveLength(before);
        expect(before).toBe(3);
    }
});

test("Ship skips a duplicate entry for the selected QA run when an older run is logged later", () => {
    publish();
    env.SCENARIO = "stale";
    env.OLD_LEDGER = "both";
    run(0, "orchestrate", "--skill", "ship", "--assignment", `parax-plan://${slug}/${key}`);
    const rows = withParaxDbReadOnly(state, db => db.query(`SELECT details_json->>'qa_run_id' AS id FROM parax_reviews
        WHERE kind='ship' ORDER BY rowid`).all());
    expect(rows).toEqual([{id: calls().at(-1).input.qa.runId}, {id: readFileSync(join(box, "old-run"), "utf8")}]);
});

test.each(["empty", "old", "selected", "read-error"])("Ship uses the selected QA run despite a stale receipt: %s ledger", prior => {
    publish();
    env.SCENARIO = "stale";
    env.OLD_LEDGER = prior;
    const content = withParaxDbReadOnly(state, db => db.query<{content: string}, []>("SELECT content FROM parax_cases").get()!.content)!;
    let job = run(prior === "read-error" ? 1 : 0, "orchestrate", "--skill", "ship", "--assignment", `parax-plan://${slug}/${key}`).jobs[0]!;
    if (prior === "read-error") {
        expect(JSON.parse(job.result_summary_json!).receipt.checkpoint.kind).toBe("ledger");
        withParaxDb(state, db => db.run("UPDATE parax_cases SET content=?", [content]));
        job = run(0, "resume", job.id).jobs[0]!;
    }
    const selected = calls().at(-1).input.qa.runId;
    expect(selected).not.toBe(readFileSync(join(box, "old-run"), "utf8"));
    const rows = withParaxDbReadOnly(state, db => db.query<{details_json: string}, []>(
        "SELECT details_json FROM parax_reviews WHERE kind='ship' ORDER BY rowid").all())!;
    expect(rows).toHaveLength(prior === "old" ? 2 : 1);
    expect(JSON.parse(rows.at(-1)!.details_json)).toMatchObject({qa_run_id: selected, qa_result: "UNVERIFIED", qa_unverified: 1});
    expect(JSON.parse(job.result_summary_json!).qa.runId).toBe(selected);
});

test("resume records finalized QA failure once before blocking on open issues", () => {
    publish();
    env.SCENARIO = "qa-fail";
    const job = run(1, "orchestrate", "--skill", "qa").jobs[0]!;
    const {runId} = JSON.parse(job.result_summary_json!).receipt.checkpoint;
    for (let attempt = 0; attempt < 2; attempt++) {
        expect(run(1, "resume", job.id)).toMatchObject({action: "blocked", jobs: [{status: "blocked"}]});
        expect(withParaxDbReadOnly(state, db => db.query(`SELECT status, details_json->>'run_id' AS id,
            details_json->>'qa_result' AS result FROM parax_reviews WHERE kind='qa'`).all()))
            .toEqual([{status: "issues", id: runId, result: "FAIL"}]);
    }
    expect(calls()).toHaveLength(1);
});

test.each(["authorized", "no-grant", "protected", "attempted", "pr-base", "policy-changed"])("Ship hands off a fast-forward only with a current grant: %s", scenario => {
    git("-C", join(box, "origin.git"), "branch", "main");
    git("-C", join(box, "origin.git"), "symbolic-ref", "HEAD", "refs/heads/main");
    git("commit", "--allow-empty", "-qm", "Search");
    const target = git("rev-parse", "HEAD");
    const pendingTip = scenario === "attempted" ? undefined : commit;
    const id = interrupted("ship", {checkpoint: {kind: "push", commit: target, remote: "origin", pendingTip}, ...delivery, ledger,
        base: scenario === "pr-base" ? "release" : "main", policyBase: scenario === "policy-changed" ? "trunk" : "main"});
    if (scenario !== "no-grant") {
        execFileSync(process.execPath, [join(root, "bin/parax-decision.ts"), "write"], {env, cwd: repo, stdio: "pipe",
            input: JSON.stringify({session: id, source: "user", decision: `Push ${target} to origin/${branch}`})});
    }
    if (scenario === "protected") {
        execFileSync(process.execPath, [join(root, "bin/parax-branch-guard.ts"), "configure"], {env, cwd: repo, stdio: "pipe",
            input: JSON.stringify({protected_branches: [branch]})});
    }
    if (scenario === "authorized" || scenario === "pr-base") {
        expect(run(0, "resume", id).jobs[0]?.status).toBe("gate_pending");
        expect(calls().map(call => call.input.checkpoint.kind)).toEqual(["push"]);
    } else {
        expect(run(1, "resume", id).jobs[0]?.status).toBe("blocked");
        expect(existsSync(join(box, "calls"))).toBeFalse();
    }
    expect(git("ls-remote", "origin", "refs/heads/feature")).toBe(`${commit}\trefs/heads/feature`);
});

test.each([["push", "documentation"], ["push", "pr_body"], ["pr", "pr_body"]])(
    "a verified %s checkpoint resumes at %s before PR material exists", (kind, firstStep) => {
        const id = interrupted("ship", {checkpoint: {kind, commit, remote: "origin"}, platform: "github", base: "main",
            docsDone: firstStep === "pr_body", ledger});
        const result = run(0, "resume", id);
        expect(result.jobs[0]?.status).toBe("completed");
        expect(calls().map(call => call.input.checkpoint.kind)).toEqual([firstStep]);
        expect(JSON.parse(result.jobs[0]!.result_summary_json!).url).toBe(url);
        expect(readFileSync(join(box, "queries"), "utf8").trim().split("\n")).toHaveLength(1);
    });

test.each(["update", "old-body", "write-error"])("only a pending first update may change the existing PR: %s", scenario => {
    env.SCENARIO = scenario;
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin", url, pendingUpdate: true}, ...delivery, ledger});
    const success = scenario === "update";
    const job = run(success ? 0 : 1, "resume", id).jobs[0]!;
    expect(job.status).toBe(success ? "completed" : "blocked");
    expect(JSON.parse(job.result_summary_json!).url).toBe(url);
    expect(readFileSync(join(box, "updated"), "utf8")).toBe(delivery.body);
    if (!success) {
        expect(JSON.parse(job.result_summary_json!).receipt.checkpoint.kind).toBe("pr");
        expect(run(1, "resume", id).action).toBe("blocked");
    }
    expect(calls()).toHaveLength(1);
    expect(withParaxDbReadOnly(state, db => db.query("SELECT status FROM parax_reviews WHERE kind='ship'").all()))
        .toEqual(success ? [{status: "shipped"}] : []);
});

test("a failed documentation continuation keeps its new PR checkpoint instead of restarting", () => {
    env.SCENARIO = "write-error";
    const id = interrupted("ship", {checkpoint: {kind: "push", commit, remote: "origin"}, platform: "github", base: "main", ledger});
    const job = run(1, "resume", id).jobs[0]!;
    expect(JSON.parse(job.result_summary_json!).receipt.checkpoint.kind).toBe("pr");
    expect(calls().map(call => call.input.checkpoint.kind)).toEqual(["documentation"]);
});

test("an existing PR URL survives the first failed readback and never becomes a create request", () => {
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin", url}, ...delivery, ledger});
    for (const scenario of ["offline", "no-pr"]) {
        env.SCENARIO = scenario;
        const job = run(1, "resume", id).jobs[0]!;
        expect(JSON.parse(job.result_summary_json!)).toMatchObject({url, receipt: {checkpoint: {kind: "pr"}}});
    }
    const queries = readFileSync(join(box, "queries"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    const lookup = ["pr", "list", "--repo", join(box, "origin"), "--state", "open", "--head", branch, "--base", "main"];
    expect(queries.map(args => args.slice(0, lookup.length))).toEqual([lookup, lookup]);
    expect(existsSync(join(box, "calls"))).toBeFalse();
});

test("a known PR URL stays with the unfinished body after documentation", () => {
    const id = interrupted("ship", {checkpoint: {kind: "pr", commit, remote: "origin", url},
        platform: "github", base: "main", docsDone: true, ledger});
    const job = run(0, "resume", id).jobs[0]!;
    expect(calls().map(call => call.input.checkpoint)).toEqual([{kind: "pr_body", commit, remote: "origin", url}]);
    expect(job.status).toBe("completed");
    expect(JSON.parse(job.result_summary_json!).url).toBe(url);
});
