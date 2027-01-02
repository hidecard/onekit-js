function rowsFrom(result) {
    return Array.isArray(result) ? result[0] : result;
}
function mapRows(result) {
    const rows = rowsFrom(result);
    return Array.isArray(rows) ? rows : [];
}
function mapExecution(result) {
    const metadata = Array.isArray(result) ? result[0] : result;
    const affectedRows = Number(metadata?.affectedRows ?? 0);
    const insertId = metadata?.insertId;
    return {
        affectedRows: Number.isFinite(affectedRows) ? affectedRows : 0,
        ...(typeof insertId === 'string' || typeof insertId === 'number' ? { insertId } : {}),
    };
}
function createTransaction(connection) {
    return {
        async query(statement, parameters) {
            return mapRows(await connection.query(statement, parameters));
        },
        async execute(statement, parameters) {
            return mapExecution(await connection.execute(statement, parameters));
        },
    };
}
/** Creates an optional mysql2-compatible DatabaseAdapter without bundling a MySQL driver. */
function createMySQLAdapter(pool) {
    return {
        async query(statement, parameters) {
            return mapRows(await pool.query(statement, parameters));
        },
        async execute(statement, parameters) {
            return mapExecution(await pool.execute(statement, parameters));
        },
        async transaction(work) {
            const connection = await pool.getConnection();
            try {
                await connection.beginTransaction();
                const result = await work(createTransaction(connection));
                await connection.commit();
                return result;
            }
            catch (error) {
                await connection.rollback();
                throw error;
            }
            finally {
                connection.release();
            }
        },
        async close() {
            await pool.end?.();
        },
    };
}

export { createMySQLAdapter };
//# sourceMappingURL=mysql.js.map
