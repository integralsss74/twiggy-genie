import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import type { TwiggyStore } from './store.js';
import type { User } from './types.js';

const JWT_SECRET = process.env.JWT_SECRET || 'twiggy-genie-dev-secret-change-in-prod';

export interface AuthPayload {
  sub: string;
  email: string;
}

export function signUserToken(user: User): string {
  const payload: AuthPayload = { sub: user.id, email: user.email };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyUserToken(token: string): AuthPayload | null {
  try {
    return jwt.verify(token, JWT_SECRET) as AuthPayload;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const parts = header.split(' ');
  if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
    return parts[1].trim();
  }
  return null;
}

export function authenticateRequest(req: Request, store: TwiggyStore): User | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const payload = verifyUserToken(token);
  if (!payload) return null;
  return store.getUserById(payload.sub) ?? null;
}

export function requireAuth(store: TwiggyStore) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = authenticateRequest(req, store);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized: valid bearer token required.' });
      return;
    }
    (req as Request & { user: User }).user = user;
    next();
  };
}
