import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(10000),
    DATABASE_URL: z.string().min(1),
    JWT_ACCESS_SECRET: z.string().min(16),
    JWT_REFRESH_SECRET: z.string().min(16),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_ALLOWED_CLIENT_IDS: z.string().default(''),
    ACCESS_TOKEN_TTL: z.string().default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    CORS_ORIGINS: z.string().default('*'),
    DB_SSL: z.enum(['true', 'false']).default('false'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    throw new Error(`Configuración inválida: ${parsed.error.issues.map((issue) => issue.path.join('.')).join(', ')}`);
}

export const config = parsed.data;
