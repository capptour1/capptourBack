export const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required but not set');
}

export const TOKEN_EXPIRY = process.env.JWT_EXPIRY || '7d';
export const TOKEN_EXPIRY_SECONDS = 7 * 24 * 60 * 60;

// Modo de validación de sesiones:
// - 'transitional' (por defecto): JWT con sid se valida contra auth.sesiones.
//   JWT antiguos sin sid pasan validación de firma/expiración únicamente.
// - 'strict': cualquier JWT sin sid es rechazado.
export const SESSION_VALIDATION_MODE =
  process.env.SESSION_VALIDATION_MODE || 'transitional';

if (!['transitional', 'strict'].includes(SESSION_VALIDATION_MODE)) {
  throw new Error(
    `SESSION_VALIDATION_MODE inválido: ${SESSION_VALIDATION_MODE}. Use 'transitional' o 'strict'.`
  );
}
