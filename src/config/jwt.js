export const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required but not set');
}

export const TOKEN_EXPIRY = process.env.JWT_EXPIRY || '7d';
