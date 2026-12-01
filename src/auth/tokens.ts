import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { PoolClient } from 'pg';
import { config } from '../config';
import { fail } from '../errors';
import type { AuthUser } from '../middleware';

export interface SessionTokens {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    refreshExpiresAt: Date;
}

function ttlToSeconds(ttl: string): number {
    const match = /^(\d+)(s|m|h|d)$/.exec(ttl);
    if (!match) {
        return 900;
    }
    const value = Number(match[1]);
    const factor = match[2] === 's' ? 1 : match[2] === 'm' ? 60 : match[2] === 'h' ? 3600 : 86400;
    return value * factor;
}

export function hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
}

export function signAccessToken(user: AuthUser): string {
    return jwt.sign(
        { username: user.username, role: user.role },
        config.JWT_ACCESS_SECRET,
        { subject: user.id, expiresIn: config.ACCESS_TOKEN_TTL as jwt.SignOptions['expiresIn'] },
    );
}

export async function issueTokens(client: PoolClient, user: AuthUser): Promise<SessionTokens> {
    const refreshToken = crypto.randomBytes(48).toString('base64url');
    const refreshExpiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400000);

    await client.query(
        'insert into public.refresh_tokens (user_id, token_hash, expires_at) values ($1, $2, $3)',
        [user.id, hashToken(refreshToken), refreshExpiresAt],
    );

    return {
        accessToken: signAccessToken(user),
        refreshToken,
        expiresIn: ttlToSeconds(config.ACCESS_TOKEN_TTL),
        refreshExpiresAt,
    };
}

export async function rotateRefreshToken(
    client: PoolClient,
    refreshToken: string,
): Promise<{ user: AuthUser; tokens: SessionTokens }> {
    const result = await client.query(
        `select rt.id, rt.user_id, rt.expires_at, p.username, p.role
           from public.refresh_tokens rt
           join public.profiles p on p.id = rt.user_id
          where rt.token_hash = $1 and rt.revoked_at is null`,
        [hashToken(refreshToken)],
    );

    const row = result.rows[0];
    if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
        fail(401, 'Refresh token inválido o vencido', 'invalid_refresh_token');
    }

    await client.query('update public.refresh_tokens set revoked_at = now() where id = $1', [row.id]);

    const user: AuthUser = {
        id: row.user_id,
        username: row.username,
        role: row.role,
    };

    return { user, tokens: await issueTokens(client, user) };
}
