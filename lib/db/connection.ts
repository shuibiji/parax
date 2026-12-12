/**
 * @fileoverview 管理账号库和项目库的路径、初始化与连接寿命
 */
import {constants, Database, SQLiteError} from "bun:sqlite";
import {chmodSync, mkdirSync, statSync} from "node:fs";
import {dirname, isAbsolute, join} from "node:path";
import {pathToFileURL} from "node:url";
import {ACCOUNT_DDL, ACCOUNT_SCHEMA_VERSION, PROJECT_DDL, PROJECT_SCHEMA_VERSION} from "./schema";
import {withTransaction} from "./transaction";

/**
 * 校验状态根目录的绝对路径
 * @param stateRoot 状态根目录
 */
function checkRoot(stateRoot: string): void {
    if (!isAbsolute(stateRoot)) {
        throw new Error("ParaX state root must be absolute");
    }
}

/**
 * 返回账号库路径
 * @param stateRoot 状态根目录
 */
export function accountDbPath(stateRoot: string): string {
    checkRoot(stateRoot);
    return join(stateRoot, "account.db");
}

/**
 * 校验项目代号是否为合法的单段目录名
 * @param slug 项目代号
 */
export function assertProjectSlug(slug: string): void {
    if (!/^[A-Za-z0-9._-]+$/.test(slug) || /^\.+$/.test(slug)) {
        throw new Error("Invalid project slug");
    }
}

/**
 * 返回指定项目的数据库路径
 * @param stateRoot 状态根目录
 * @param slug 项目代号
 */
export function projectDbPath(stateRoot: string, slug: string): string {
    checkRoot(stateRoot);
    assertProjectSlug(slug);
    return join(stateRoot, "projects", slug, "index.db");
}

/**
 * 在首写争锁时给其他连接留出切换日志模式的时间
 * @param db 写连接
 */
function enableWal(db: Database): void {
    const deadline = Date.now() + 5000;
    while (true) {
        try {
            db.exec("PRAGMA journal_mode = WAL");
            return;
        } catch (error) {
            if (!(error instanceof SQLiteError) || error.code !== "SQLITE_BUSY" || Date.now() >= deadline) {
                throw error;
            }
            Bun.sleepSync(10);
        }
    }
}

/**
 * 在写锁内初始化新库并向回调提供写连接
 * @param path 数据库文件路径
 * @param ddl 本库的建表和索引语句
 * @param version 本库的结构版本
 * @param fn 同步读写操作
 */
function withWritableDb<T>(path: string, ddl: string, version: number, fn: (db: Database) => T): T {
    mkdirSync(dirname(path), {recursive: true, mode: 0o700});
    const fresh = !statSync(path, {throwIfNoEntry: false});
    const db = new Database(path, {create: true});
    try {
        if (fresh) {
            chmodSync(path, 0o600);
        }
        db.exec("PRAGMA busy_timeout = 5000");
        enableWal(db);
        db.exec("PRAGMA foreign_keys = ON");
        withTransaction(db, () => {
            const row = db.query<{user_version: number}, []>("PRAGMA user_version").get()!;
            if (row.user_version === 0) {
                db.exec(ddl);
                db.exec(`PRAGMA user_version = ${version}`);
            }
        });
        return fn(db);
    } finally {
        db.close();
    }
}

/**
 * 只读打开现有库，缺库时直接返回空值
 * @param path 数据库文件路径
 * @param fn 同步查询操作
 */
function withReadOnlyDb<T>(path: string, fn: (db: Database) => T): T | null {
    try {
        statSync(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    // 有日志时读取已提交的页面，无日志时避免创建旁文件
    const db = statSync(`${path}-wal`, {throwIfNoEntry: false})
        ? new Database(path, {readonly: true})
        : new Database(`${pathToFileURL(path).href}?immutable=1`, constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI);
    try {
        db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON");
        return fn(db);
    } finally {
        db.close();
    }
}

/**
 * 在账号库上执行同步读写
 * @param stateRoot 状态根目录
 * @param fn 同步读写操作
 */
export function withAccountDb<T>(stateRoot: string, fn: (db: Database) => T): T {
    return withWritableDb(accountDbPath(stateRoot), ACCOUNT_DDL, ACCOUNT_SCHEMA_VERSION, fn);
}

/**
 * 在项目库上执行同步读写
 * @param stateRoot 状态根目录
 * @param slug 项目代号
 * @param fn 同步读写操作
 */
export function withProjectDb<T>(stateRoot: string, slug: string, fn: (db: Database) => T): T {
    return withWritableDb(projectDbPath(stateRoot, slug), PROJECT_DDL, PROJECT_SCHEMA_VERSION, fn);
}

/**
 * 查询已有账号库
 * @param stateRoot 状态根目录
 * @param fn 同步查询操作
 */
export function withAccountDbReadOnly<T>(stateRoot: string, fn: (db: Database) => T): T | null {
    return withReadOnlyDb(accountDbPath(stateRoot), fn);
}

/**
 * 查询已有项目库
 * @param stateRoot 状态根目录
 * @param slug 项目代号
 * @param fn 同步查询操作
 */
export function withProjectDbReadOnly<T>(stateRoot: string, slug: string, fn: (db: Database) => T): T | null {
    return withReadOnlyDb(projectDbPath(stateRoot, slug), fn);
}
