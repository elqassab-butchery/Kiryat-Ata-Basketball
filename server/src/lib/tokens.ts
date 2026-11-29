import crypto from 'crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { Role } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../prisma';

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  phone: string;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.ACCESS_TOKEN_TTL,
    issuer: 'kiryat-ata-basketball',
  } as SignOptions);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.JWT_ACCESS_SECRET, { issuer: 'kiryat-ata-basketball' }) as AccessTokenPayload;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Issues an opaque refresh token. Only its hash is stored, so a database leak
 * does not hand out sessions.
 */
export async function issueRefreshToken(userId: string, userAgent?: string): Promise<string> {
  const token = crypto.randomBytes(48).toString('hex');
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.refreshToken.create({
    data: { userId, tokenHash: hashToken(token), expiresAt, userAgent: userAgent?.slice(0, 255) },
  });

  return token;
}

export async function consumeRefreshToken(token: string) {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });

  if (!record || record.revokedAt || record.expiresAt < new Date()) {
    return null;
  }

  // Removed staff lose access; nobody else is ever shut out (see admitUser).
  if (record.user.deletedAt && record.user.role !== 'PARENT') return null;

  // Rotate: the presented token is burned and the caller issues a fresh one.
  // Conditional, so the same token presented twice at once only works once —
  // a copy in someone else's hands cannot quietly ride alongside the real one.
  const burned = await prisma.refreshToken.updateMany({
    where: { id: record.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (burned.count === 0) return null;

  return record.user;
}

export async function revokeRefreshToken(token: string): Promise<void> {
  await prisma.refreshToken
    .updateMany({ where: { tokenHash: hashToken(token), revokedAt: null }, data: { revokedAt: new Date() } })
    .catch(() => undefined);
}

export async function revokeAllUserTokens(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}
