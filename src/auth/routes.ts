import { Router } from 'express';
import { z } from 'zod';
import { withDb } from '../db';
import { HttpError } from '../errors';
import { asyncHandler, requireAuth } from '../middleware';
import { googleMetadata, verifyGoogleIdToken } from './google';
import { hashPassword, verifyPassword } from './password';
import { hashToken, issueTokens, rotateRefreshToken } from './tokens';

export const authRouter = Router();

const googleSchema = z.object({
    idToken: z.string().min(10),
});

const refreshSchema = z.object({
    refreshToken: z.string().min(10),
});

const emailCredentialsSchema = z.object({
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(8).max(72),
});

const registerSchema = emailCredentialsSchema.extend({
    fullName: z.string().trim().min(2).max(80),
    category: z.enum(['1ª', '2ª', '3ª', '4ª', '5ª', '6ª', '7ª']).optional(),
    division: z.enum(['Caballeros', 'Damas', 'Mixto']).optional(),
});

function publicUser(user: { id: string; username: string; role: string }) {
    return { id: user.id, username: user.username, role: user.role };
}

function emailMetadata(fullName: string, email: string, category?: string, division?: string) {
    const metadata = googleMetadata({ sub: '', email, name: fullName });
    return {
        ...metadata,
        category: category ?? metadata.category,
        division: division ?? metadata.division,
    };
}

authRouter.post(
    '/google',
    asyncHandler(async (req, res) => {
        const { idToken } = googleSchema.parse(req.body);
        const identity = await verifyGoogleIdToken(idToken);

        const result = await withDb(null, async (client) => {
            const metadata = googleMetadata(identity);

            await client.query(
                `insert into public.auth_users (email, raw_user_meta_data)
                 values ($1, $2::jsonb)
                 on conflict (email) do nothing`,
                [identity.email, JSON.stringify(metadata)],
            );

            const found = await client.query(
                'select id, username, role from public.profiles where email = $1',
                [identity.email],
            );
            const row = found.rows[0];
            if (!row) {
                throw new HttpError(500, 'No se pudo crear el perfil');
            }

            await client.query(
                `update public.profiles
                    set avatar_url = coalesce($1, avatar_url),
                        is_online = true,
                        last_seen = now()
                  where id = $2`,
                [identity.picture ?? null, row.id],
            );

            const user = { id: row.id, username: row.username, role: row.role };
            return { user, tokens: await issueTokens(client, user) };
        });

        res.status(200).json({ user: publicUser(result.user), ...result.tokens });
    }),
);

authRouter.post(
    '/register',
    asyncHandler(async (req, res) => {
        const { email, password, fullName, category, division } = registerSchema.parse(req.body);

        const result = await withDb(null, async (client) => {
            const existing = await client.query(
                'select 1 from public.auth_users where lower(email) = $1',
                [email],
            );
            if (existing.rowCount) {
                throw new HttpError(409, 'Ya existe una cuenta con ese email', 'email_taken');
            }

            await client.query(
                `insert into public.auth_users (email, raw_user_meta_data, password_hash)
                 values ($1, $2::jsonb, $3)`,
                [
                    email,
                    JSON.stringify(emailMetadata(fullName, email, category, division)),
                    hashPassword(password),
                ],
            );

            const found = await client.query(
                'select id, username, role from public.profiles where lower(email) = $1',
                [email],
            );
            const row = found.rows[0];
            if (!row) {
                throw new HttpError(500, 'No se pudo crear el perfil');
            }

            const user = { id: row.id, username: row.username, role: row.role };
            return { user, tokens: await issueTokens(client, user) };
        });

        res.status(201).json({ user: publicUser(result.user), ...result.tokens });
    }),
);

authRouter.post(
    '/login',
    asyncHandler(async (req, res) => {
        const { email, password } = emailCredentialsSchema.parse(req.body);

        const result = await withDb(null, async (client) => {
            const found = await client.query(
                `select p.id, p.username, p.role, a.password_hash
                   from public.auth_users a
                   join public.profiles p on p.id = a.id
                  where lower(a.email) = $1`,
                [email],
            );
            const row = found.rows[0];
            if (!row || !verifyPassword(password, row.password_hash)) {
                throw new HttpError(401, 'Email o contraseña incorrectos', 'invalid_credentials');
            }

            await client.query(
                'update public.profiles set is_online = true, last_seen = now() where id = $1',
                [row.id],
            );

            const user = { id: row.id, username: row.username, role: row.role };
            return { user, tokens: await issueTokens(client, user) };
        });

        res.status(200).json({ user: publicUser(result.user), ...result.tokens });
    }),
);

authRouter.post(
    '/refresh',
    asyncHandler(async (req, res) => {
        const { refreshToken } = refreshSchema.parse(req.body);
        const result = await withDb(null, (client) => rotateRefreshToken(client, refreshToken));
        res.status(200).json({ user: publicUser(result.user), ...result.tokens });
    }),
);

authRouter.post(
    '/logout',
    asyncHandler(async (req, res) => {
        const { refreshToken } = refreshSchema.parse(req.body);
        await withDb(null, (client) =>
            client.query(
                'update public.refresh_tokens set revoked_at = now() where token_hash = $1 and revoked_at is null',
                [hashToken(refreshToken)],
            ),
        );
        res.status(200).json({ ok: true });
    }),
);

authRouter.get(
    '/me',
    requireAuth,
    asyncHandler(async (req, res) => {
        const result = await withDb(req.user!.id, async (client) => {
            const found = await client.query(
                `select id, username, full_name, initials, avatar_url, role, elo, category, division, club
                   from public.profiles where id = $1`,
                [req.user!.id],
            );
            const row = found.rows[0];
            if (!row) {
                throw new HttpError(404, 'Perfil no encontrado');
            }
            return row;
        });
        res.status(200).json(result);
    }),
);
