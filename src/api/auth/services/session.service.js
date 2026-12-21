import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import AuthDAO from '../dao/auth.dao.js';
import AppError from '../../../utils/appError.js';
import {
  JWT_SECRET,
  JWT_ALGORITHM,
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_DAYS,
} from '../../../config/jwt.js';

/**
 * Servicio del ciclo de vida de sesiones (Access Token + Refresh Token).
 *
 * - Access Token: JWT HS256, 900 s, claims userId, userType, sid, iat, exp.
 * - Refresh Token opaco `<sid>.<secreto>`: secreto de 32 bytes (CSPRNG, base64url).
 *   En auth.sesiones solo se guarda el SHA-256 (hex) del secreto, nunca el refresh.
 * - No depende de Express ni construye respuestas HTTP: los fallos de negocio se
 *   traducen a AppError.
 *
 * Propiedad de las transacciones:
 * - createSession: si el llamador pasa `options.transaction`, la transacción es suya
 *   (el servicio no hace commit ni rollback). Si no, el servicio abre y cierra la suya.
 * - refreshSession: siempre abre y cierra su propia transacción (SELECT ... FOR UPDATE
 *   sobre la fila de sesión). La revocación por reutilización se confirma (commit)
 *   ANTES de lanzar el 401: nunca se lanza una excepción dentro de la transacción
 *   para señalar la reutilización, porque provocaría rollback de la revocación.
 * - revokeSession y validateAccess: operaciones atómicas de una sentencia, sin transacción.
 *
 * Limitación multi-instancia: el aviso de revocación (registerRevocationListener)
 * es un callback en proceso; con varias instancias del backend solo alcanza a los
 * sockets de la instancia que revoca (no hay Redis ni bus compartido).
 */

const SESSION_INVALID_MESSAGE = 'Sesión inválida o expirada';
const MAX_SID = 2147483647; // integer de PostgreSQL
const REFRESH_FORMAT = /^([1-9]\d{0,9})\.([A-Za-z0-9_-]{43})$/; // 32 bytes en base64url = 43 chars

// ─── Utilidades internas ──────────────────────────────────────────────────────

const generateRefreshSecret = () => crypto.randomBytes(32).toString('base64url');

const hashSecret = (secret) =>
  crypto.createHash('sha256').update(secret).digest('hex');

const buildRefreshToken = (sid, secret) => `${sid}.${secret}`;

const parseRefreshToken = (input) => {
  if (input === undefined || input === null || input === '') {
    throw new AppError('Refresh token requerido', 400);
  }
  const match = typeof input === 'string' ? REFRESH_FORMAT.exec(input) : null;
  const sid = match ? Number(match[1]) : NaN;
  if (!match || sid > MAX_SID) {
    throw new AppError('Refresh token con formato inválido', 400);
  }
  return { sid, secret: match[2] };
};

// Comparación en tiempo constante de dos hashes hex.
const hashesEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
};

const signAccessToken = ({ userId, userType, sid }) =>
  jwt.sign({ userId, userType, sid }, JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });

const isPositiveInt = (n) => Number.isInteger(n) && n > 0;

const tokenError = (message, code) => {
  const err = new AppError(message, 401);
  err.code = code;
  return err;
};

// Verifica firma (solo HS256), claims obligatorios y, salvo ignoreExpiration, la expiración.
const verifyAccessJwt = (token, { ignoreExpiration = false } = {}) => {
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, {
      algorithms: [JWT_ALGORITHM],
      ignoreExpiration,
    });
  } catch (err) {
    if (err?.name === 'TokenExpiredError') {
      throw tokenError('Token expirado', 'TOKEN_EXPIRED');
    }
    throw tokenError('Token inválido', 'TOKEN_INVALID');
  }
  const validUserType =
    payload.userType === null || Number.isInteger(payload.userType);
  if (
    !payload ||
    typeof payload !== 'object' ||
    !isPositiveInt(payload.userId) ||
    !isPositiveInt(payload.sid) ||
    !validUserType ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number' ||
    payload.exp - payload.iat > ACCESS_TOKEN_TTL_SECONDS
  ) {
    throw tokenError('Token inválido', 'TOKEN_INVALID');
  }
  return payload;
};

// Único 401 uniforme de refresh. El motivo real solo va al log interno
// (sin tokens ni hashes).
const uniformRefreshError = (reason, sid) => {
  console.warn(`[SESSION] refresh rechazado: ${reason} sid=${sid}`);
  return new AppError(SESSION_INVALID_MESSAGE, 401);
};

// ─── Aviso de revocación (lo consume el componente de sockets) ────────────────

let revocationListener = null;

const registerRevocationListener = (fn) => {
  revocationListener = typeof fn === 'function' ? fn : null;
};

// Un fallo del listener nunca altera el resultado de la revocación.
const notifyRevoked = (sid, userId, reason) => {
  if (!revocationListener) return;
  try {
    revocationListener({ sid, userId, reason });
  } catch (err) {
    console.warn(`[SESSION] fallo al notificar revocación sid=${sid}: ${err.message}`);
  }
};

// ─── Creación de sesión (login tradicional y social) ──────────────────────────

/**
 * Único punto de creación de sesiones. `user` = { id, tipo_usuario }.
 * Devuelve { accessToken, refreshToken, sid } tras confirmar la transacción.
 */
const createSession = async ({ user, provider, device, ip }, options = {}) => {
  const ownsTransaction = !options.transaction;
  const t = options.transaction ?? (await AuthDAO.start_transaction());
  try {
    const secret = generateRefreshSecret();
    const sid = Number(await AuthDAO.reserveSessionId(t));
    await AuthDAO.createSession(
      sid,
      user.id,
      hashSecret(secret),
      REFRESH_TOKEN_TTL_DAYS,
      provider,
      device || null,
      ip || null,
      t
    );
    const accessToken = signAccessToken({
      userId: user.id,
      userType: user.tipo_usuario ?? null,
      sid,
    });
    if (ownsTransaction) await t.commit();
    return { accessToken, refreshToken: buildRefreshToken(sid, secret), sid };
  } catch (error) {
    if (ownsTransaction && !t.finished) await t.rollback();
    throw error;
  }
};

// ─── Renovación (rotación del refresh) ────────────────────────────────────────

/**
 * Valida y rota el refresh. Devuelve { accessToken, refreshToken }.
 * Errores: 400 (campo ausente o estructura inválida), 401 uniforme, otros => 500.
 */
const refreshSession = async (refreshTokenInput) => {
  const { sid, secret } = parseRefreshToken(refreshTokenInput);
  const presentedHash = hashSecret(secret);

  const t = await AuthDAO.start_transaction();
  let outcome;
  try {
    const session = await AuthDAO.findSessionForUpdate(sid, t);

    if (!session) {
      outcome = { type: 'rejected', reason: 'sid_inexistente' };
    } else if (!session.activo) {
      outcome = { type: 'rejected', reason: 'sesion_inactiva' };
    } else if (!session.vigente) {
      outcome = { type: 'rejected', reason: 'sesion_vencida' };
    } else if (hashesEqual(presentedHash, session.refresh_token_hash)) {
      const user = await AuthDAO.findUserTypeById(session.id_usuario, t);
      if (!user) {
        outcome = { type: 'rejected', reason: 'usuario_inexistente' };
      } else {
        const newSecret = generateRefreshSecret();
        const affected = await AuthDAO.rotateRefresh(
          {
            sessionId: sid,
            expectedHash: session.refresh_token_hash,
            newHash: hashSecret(newSecret),
            ttlDays: REFRESH_TOKEN_TTL_DAYS,
          },
          t
        );
        if (affected !== 1) {
          // La fila está bloqueada por esta transacción: no puede ocurrir.
          throw new Error('Invariante de rotación violada');
        }
        outcome = {
          type: 'rotated',
          tokens: {
            accessToken: signAccessToken({
              userId: session.id_usuario,
              userType: user.tipo_usuario ?? null,
              sid,
            }),
            refreshToken: buildRefreshToken(sid, newSecret),
          },
        };
      }
    } else if (
      session.refresh_hash_anterior &&
      hashesEqual(presentedHash, session.refresh_hash_anterior)
    ) {
      // Reutilización del refresh inmediatamente anterior: se revoca SOLO esta
      // sesión (sid + id_usuario de la fila bloqueada). Se registra el resultado
      // sin lanzar, para que el commit confirme la revocación.
      await AuthDAO.invalidateSessionBySid(sid, session.id_usuario, 'reuse', t);
      outcome = { type: 'reuse', userId: session.id_usuario };
    } else {
      // Hash desconocido: no revoca nada (conocer un sid no permite revocar sesiones ajenas).
      outcome = { type: 'rejected', reason: 'hash_desconocido' };
    }

    if (outcome.type === 'rejected') {
      await t.rollback();
    } else {
      await t.commit();
    }
  } catch (error) {
    if (!t.finished) {
      try {
        await t.rollback();
      } catch (rollbackError) {
        console.warn(`[SESSION] rollback fallido: ${rollbackError.message}`);
      }
    }
    throw error;
  }

  // Fuera del try: la transacción ya está cerrada.
  if (outcome.type === 'rotated') return outcome.tokens;
  if (outcome.type === 'reuse') {
    notifyRevoked(sid, outcome.userId, 'reuse');
    throw uniformRefreshError('reuse', sid);
  }
  throw uniformRefreshError(outcome.reason, sid);
};

// ─── Revocación individual (logout) ───────────────────────────────────────────

/**
 * Revoca únicamente la sesión `sid` del usuario `userId`. Idempotente.
 * Devuelve { revoked }. 403 si la sesión existe pero es de otro usuario.
 */
const revokeSession = async ({ sid, userId, reason = 'logout' }) => {
  const affected = await AuthDAO.invalidateSessionBySid(sid, userId, reason);
  if (affected > 0) {
    notifyRevoked(sid, userId, reason);
    return { revoked: true };
  }

  const sessions = await AuthDAO.getSessionById(sid);
  if (sessions.length === 0) {
    return { revoked: false };
  }
  if (!sessions.some((s) => s.id_usuario === userId)) {
    throw new AppError('No autorizado para revocar esta sesión', 403);
  }
  // Propia y ya inactiva: idempotente. Se reafirma la desconexión de sockets.
  notifyRevoked(sid, userId, reason);
  return { revoked: false };
};

// ─── Validación del access token (HTTP y sockets) ─────────────────────────────

/**
 * Valida un access token vigente contra auth.sesiones. Devuelve
 * { userId, userType, sid, exp }. Errores de BD se propagan sin envolver.
 */
const validateAccess = async (token) => {
  const payload = verifyAccessJwt(token, { ignoreExpiration: false });
  const session = await AuthDAO.findSessionBySid(payload.sid, payload.userId);
  if (!session) {
    throw tokenError('Sesión no encontrada o revocada', 'SESSION_NOT_FOUND');
  }
  if (!session.activo) {
    throw tokenError('Sesión revocada', 'SESSION_REVOKED');
  }
  if (!session.vigente) {
    throw tokenError('Sesión expirada', 'SESSION_EXPIRED');
  }
  return {
    userId: payload.userId,
    userType: payload.userType,
    sid: payload.sid,
    exp: payload.exp,
  };
};

/**
 * Solo para logout: acepta un access EXPIRADO si firma HS256 y claims son válidos.
 * No consulta la BD y no se usa fuera de logoutAuth (validateAccess sigue siendo estricto).
 */
const decodeLogoutToken = (token) => {
  const payload = verifyAccessJwt(token, { ignoreExpiration: true });
  return { userId: payload.userId, userType: payload.userType, sid: payload.sid };
};

export default {
  createSession,
  refreshSession,
  revokeSession,
  validateAccess,
  decodeLogoutToken,
  registerRevocationListener,
  // Internos expuestos para pruebas unitarias.
  _internals: {
    generateRefreshSecret,
    hashSecret,
    buildRefreshToken,
    parseRefreshToken,
    hashesEqual,
    signAccessToken,
    verifyAccessJwt,
  },
};
