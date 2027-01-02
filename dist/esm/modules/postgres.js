function executionResult(result, options) {
    const row = result.rows[0];
    const insertId = options.insertIdColumn ? row?.[options.insertIdColumn] : undefined;
    return {
        affectedRows: result.rowCount ?? 0,
        ...(typeof insertId === 'number' || typeof insertId === 'string' ? { insertId } : {}),
    };
}
function createTransaction(client, options) {
    return {
        async query(statement, parameters = []) {
            const result = await client.query(statement, parameters);
            return result.rows;
        },
        async execute(statement, parameters = []) {
            return executionResult(await client.query(statement, parameters), options);
        },
    };
}
/**
 * Wraps a pg-compatible pool/client without bundling a PostgreSQL driver.
 * The application owns connection configuration, pooling, and credentials.
 */
function createPostgreSQLAdapter(pool, options = {}) {
    const queryTransaction = createTransaction(pool, options);
    return {
        query: queryTransaction.query,
        execute: queryTransaction.execute,
        async transaction(work) {
            const client = pool.connect ? await pool.connect() : pool;
            const transaction = createTransaction(client, options);
            await client.query('BEGIN');
            try {
                const value = await work(transaction);
                await client.query('COMMIT');
                return value;
            }
            catch (error) {
                try {
                    await client.query('ROLLBACK');
                }
                catch {
                    // Preserve the original transaction failure.
                }
                throw error;
            }
            finally {
                if (pool.connect)
                    await client.release?.();
            }
        },
        async close() {
            await pool.end?.();
        },
    };
}

export { createPostgreSQLAdapter };
//# sourceMappingURL=postgres.js.map
