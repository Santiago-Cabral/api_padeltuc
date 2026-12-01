import { Pool, type PoolClient } from 'pg';
import { config } from './config';

export const pool = new Pool({
    connectionString: config.DATABASE_URL,
    ssl: config.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    max: 10,
});

export async function withDb<T>(
    userId: string | null,
    work: (client: PoolClient) => Promise<T>,
): Promise<T> {
    const client = await pool.connect();

    try {
        await client.query('begin');
        if (userId) {
            await client.query('select set_config($1, $2, true)', ['app.user_id', userId]);
        }
        const result = await work(client);
        await client.query('commit');
        return result;
    } catch (error) {
        await client.query('rollback');
        throw error;
    } finally {
        client.release();
    }
}
