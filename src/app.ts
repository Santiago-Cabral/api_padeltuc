import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { authRouter } from './auth/routes';
import { config } from './config';
import { pool } from './db';
import { HttpError } from './errors';
import { apiRouter } from './routes/api';

const app = express();

const corsOrigins = config.CORS_ORIGINS === '*'
    ? true
    : config.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);

app.use(helmet());
app.use(cors({ origin: corsOrigins }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res, next) => {
    pool.query('select 1')
        .then(() => res.status(200).json({ ok: true }))
        .catch(next);
});

app.use('/api/auth', authRouter);
app.use('/api', apiRouter);

app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ZodError) {
        res.status(400).json({
            error: 'validation_error',
            issues: error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        });
        return;
    }

    if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.code ?? 'http_error', message: error.message });
        return;
    }

    if (typeof error === 'object' && error !== null && 'code' in error) {
        if (error.code === '23505') {
            res.status(409).json({ error: 'conflict', message: 'El recurso ya existe' });
            return;
        }
        if (error.code === '23514') {
            res.status(409).json({ error: 'conflict', message: 'La operación no cumple las reglas del torneo' });
            return;
        }
    }

    console.error(error);
    res.status(500).json({ error: 'internal_error' });
});

export default app;
