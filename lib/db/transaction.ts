/**
 * @fileoverview 按连接管理同步写事务和嵌套保存点
 */
import {type Database, SQLiteError} from "bun:sqlite";

// 每个连接的事务嵌套层数决定保存点名称
const depths = new WeakMap<Database, number>();

/**
 * 在同一连接上提交同步操作，出错时回滚当前层
 * @param db 写连接
 * @param fn 事务内的同步操作
 */
export function withTransaction<T>(db: Database, fn: (db: Database) => T): T {
    const depth = depths.get(db) ?? 0;
    const point = `parax_${depth}`;
    db.run(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${point}`);
    depths.set(db, depth + 1);
    try {
        const result = fn(db);
        db.run(depth === 0 ? "COMMIT" : `RELEASE ${point}`);
        return result;
    } catch (error) {
        if (depth === 0) {
            db.run("ROLLBACK");
        } else {
            db.run(`ROLLBACK TO ${point}; RELEASE ${point}`);
        }
        throw error;
    } finally {
        if (depth === 0) {
            depths.delete(db);
        } else {
            depths.set(db, depth);
        }
    }
}

/**
 * 数据库忙时让出事件循环，稍后重试同步写入
 * @param write 本次要提交的同步写操作
 */
export async function withSqliteBusyRetry<T>(write: () => T): Promise<T> {
    const deadline = Date.now() + 5000;
    while (true) {
        try {
            return write();
        } catch (error) {
            if (!(error instanceof SQLiteError) || error.code !== "SQLITE_BUSY" || Date.now() >= deadline) {
                throw error;
            }
            await Bun.sleep(10);
        }
    }
}
