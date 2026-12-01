import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config';
import { HttpError } from './errors';

export interface AuthUser {
    id: string;
    username: string;
    role: string;
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthUser;
        }
    }
}

export const asyncHandler =
    (handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
    (req, res, next) => {
        Promise.resolve(handler(req, res)).catch(next);
    };

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
        next(new HttpError(401, 'Falta el token de acceso', 'unauthorized'));
        return;
    }

    try {
        const payload = jwt.verify(header.slice(7), config.JWT_ACCESS_SECRET) as jwt.JwtPayload;
        if (!payload.sub) {
            throw new Error('Token sin sujeto');
        }
        req.user = {
            id: payload.sub,
            username: String(payload.username ?? ''),
            role: String(payload.role ?? 'athlete'),
        };
        next();
    } catch {
        next(new HttpError(401, 'Token de acceso inválido o vencido', 'unauthorized'));
    }
}
