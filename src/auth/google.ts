import { OAuth2Client } from 'google-auth-library';
import { config } from '../config';
import { HttpError } from '../errors';

const client = new OAuth2Client(config.GOOGLE_CLIENT_ID);

const audiences = Array.from(
    new Set(
        [config.GOOGLE_CLIENT_ID, ...config.GOOGLE_ALLOWED_CLIENT_IDS.split(',')]
            .map((value) => value.trim())
            .filter(Boolean),
    ),
);

export interface GoogleIdentity {
    sub: string;
    email: string;
    name: string;
    picture?: string;
}

function usernameFromEmail(email: string): string {
    const base = email
        .split('@')[0]
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '')
        .slice(0, 30);
    return base || 'jugador';
}

export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity> {
    let payload;
    try {
        const ticket = await client.verifyIdToken({
            idToken,
            audience: audiences,
        });
        payload = ticket.getPayload();
    } catch {
        throw new HttpError(401, 'Token de Google inválido', 'invalid_google_token');
    }

    if (!payload?.sub || !payload.email) {
        throw new HttpError(401, 'El token de Google no incluye identidad válida', 'invalid_google_token');
    }
    if (payload.email_verified === false) {
        throw new HttpError(401, 'El email de Google no está verificado', 'invalid_google_token');
    }

    return {
        sub: payload.sub,
        email: payload.email,
        name: payload.name ?? payload.email.split('@')[0],
        picture: payload.picture,
    };
}

export function googleMetadata(identity: GoogleIdentity): Record<string, string> {
    const parts = identity.name.trim().split(/\s+/);
    const initials = parts.length > 1
        ? `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase()
        : identity.name.slice(0, 2).toUpperCase();

    return {
        username: usernameFromEmail(identity.email),
        full_name: identity.name,
        initials,
        category: '7ª',
        division: 'Caballeros',
        role: 'athlete',
    };
}
