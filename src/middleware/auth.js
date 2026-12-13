import jwt from 'jsonwebtoken';
import AppError from '../utils/appError.js';
import { JWT_SECRET } from '../config/jwt.js';
import AuthDAO from '../api/auth/dao/auth.dao.js';

/**
 * Middleware de autenticación JWT para rutas HTTP.
 * Extrae el token del header Authorization (Bearer <token>)
 * y establece req.user = { id, userType }.
 *
 * Cuando el JWT contiene el claim `sid`, valida adicionalmente que la
 * sesión exista en auth.sesiones y esté activa. Durante el período de
 * transición, los JWT antiguos sin `sid` pasan la validación de firma y
 * expiración únicamente.
 */
const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Token requerido' });
    }

    const token = authHeader.split(' ')[1];
    const payload = jwt.verify(token, JWT_SECRET);

    // Si el JWT tiene sid, validar que la sesión esté activa
    if (payload.sid) {
      const session = await AuthDAO.findSessionBySid(payload.sid, payload.userId);
      if (!session) {
        return res.status(401).json({ message: 'Sesión no encontrada o revocada' });
      }
      if (!session.activo) {
        return res.status(401).json({ message: 'Sesión revocada' });
      }
      if (session.expira_en < new Date()) {
        return res.status(401).json({ message: 'Sesión expirada' });
      }
    }

    req.user = { id: payload.userId, userType: payload.userType };
    next();
  } catch (err) {
    return res.status(401).json({ message: 'Token inválido o expirado' });
  }
};

export default authMiddleware;
