import AppError from '../utils/appError.js';
import SessionService from '../api/auth/services/session.service.js';

/**
 * Middleware de autenticación para rutas HTTP.
 * Extrae el Access Token del header Authorization (Bearer <token>) y delega en
 * SessionService.validateAccess: firma HS256, expiración, claims obligatorios,
 * existencia de la sesión, pertenencia al usuario, estado activo y vigencia en BD.
 * Establece req.user = { id, userType, sid }.
 *
 * Todos los fallos de token/sesión responden el mismo 401 (la causa solo va al log).
 * Un error de BD responde 500 (nunca se deja pasar la petición). Sin escrituras
 * por petición (no actualiza ultimo_uso_en).
 */
const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Token requerido' });
    }
    const token = authHeader.split(' ')[1];
    const identity = await SessionService.validateAccess(token);
    req.user = {
      id: identity.userId,
      userType: identity.userType,
      sid: identity.sid,
    };
    return next();
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 401) {
      console.warn(`[SESSION] acceso HTTP rechazado: ${err.code || 'UNAUTHORIZED'}`);
      return res.status(401).json({ message: 'Token inválido o expirado' });
    }
    console.error('[AUTH_MIDDLEWARE]', err);
    return res.status(500).json({ message: 'Error interno' });
  }
};

export default authMiddleware;
