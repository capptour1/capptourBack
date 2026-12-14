import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/jwt.js';

/**
 * Middleware de autenticación específico para el endpoint de logout.
 *
 * Verifica únicamente la firma del JWT (ignora la expiración) para permitir
 * el cierre de sesión incluso cuando el token ya expiró o la sesión ya fue
 * revocada. Nunca permite que un token con firma incorrecta revoque una sesión.
 *
 * Establece req.user = { userId, userType, sid } para uso del controlador.
 */
const logoutAuthMiddleware = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Token requerido' });
    }

    const token = authHeader.split(' ')[1];

    // Verificar únicamente la firma; ignorar expiración para permitir
    // logout de tokens ya expirados con firma válida.
    const payload = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });

    req.user = {
      userId: payload.userId,
      userType: payload.userType,
      sid: payload.sid,
    };

    next();
  } catch (err) {
    return res.status(401).json({ message: 'Token inválido' });
  }
};

export default logoutAuthMiddleware;
