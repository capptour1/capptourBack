import SessionService from '../api/auth/services/session.service.js';

/**
 * Middleware de autenticación específico para el endpoint de logout.
 *
 * Verifica firma HS256 y claims obligatorios, e ignora la expiración (solo aquí)
 * para permitir el cierre de sesión con un access expirado. No consulta la BD:
 * la pertenencia de la sesión al usuario la protege el controlador/servicio.
 * Nunca permite que un token con firma incorrecta revoque una sesión.
 *
 * Establece req.user = { id, userId, userType, sid }.
 */
const logoutAuthMiddleware = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Token requerido' });
    }
    const token = authHeader.split(' ')[1];
    const identity = SessionService.decodeLogoutToken(token);
    req.user = {
      id: identity.userId,
      userId: identity.userId,
      userType: identity.userType,
      sid: identity.sid,
    };
    next();
  } catch (err) {
    return res.status(401).json({ message: 'Token inválido' });
  }
};

export default logoutAuthMiddleware;
