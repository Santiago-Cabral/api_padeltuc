import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;

export function hashPassword(password: string): string {
    const salt = randomBytes(16).toString('hex');
    const derived = scryptSync(password, salt, KEY_LENGTH).toString('hex');
    return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
    if (!storedHash) return false;

    const [scheme, salt, expectedHex] = storedHash.split('$');
    if (scheme !== 'scrypt' || !salt || !expectedHex) return false;

    const expected = Buffer.from(expectedHex, 'hex');
    if (expected.length !== KEY_LENGTH) return false;

    const actual = scryptSync(password, salt, KEY_LENGTH);
    return timingSafeEqual(actual, expected);
}
