import { Server } from 'socket.io';
import chatSocket from './chat.socket.js';
import requestSocket from './request.socket.js';
import notificationSocket from './notification.socket.js';
import locationSocket from './location.socket.js';
import SessionService from '../api/auth/services/session.service.js';
import AppError from '../utils/appError.js';

// Instancia global de io — se exporta para que los servicios puedan emitir
let _io = null;
export const getIo = () => _io;

// Desconecta únicamente los sockets de la sesión `sid` (sala `session:${sid}`).
// Sin Redis ni adaptador compartido, disconnectSockets solo alcanza a esta
// instancia: con varias instancias del backend los sockets de otras no se
// desconectarían (limitación documentada; hoy se despliega una sola instancia).
export const disconnectSession = (sid) => {
  _io?.in(`session:${sid}`).disconnectSockets(true);
};

// ── Middleware de autenticación del handshake ────────────────────────────────
// El cliente envía el Access Token en handshake.auth.token.
export const authenticateHandshake = async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Token requerido'));
    }
    const identity = await SessionService.validateAccess(token);
    socket.user = {
      id: identity.userId,
      userType: identity.userType,
      sid: identity.sid,
    };
    socket.data.accessToken = token;
    socket.data.accessExp = identity.exp;
    return next();
  } catch (err) {
    if (err instanceof AppError) {
      console.warn('⚠️  Token/sesión inválidos en socket:', err.code || err.message);
      const error = new Error('Token inválido');
      error.data = { code: err.code || 'TOKEN_INVALID' };
      return next(error);
    }
    console.error('[SOCKET_AUTH]', err);
    return next(new Error('Error de autenticación'));
  }
};

// ── Conexión autenticada ─────────────────────────────────────────────────────
// Orden (todo síncrono hasta registrar los handlers, para que ningún paquete se
// procese antes de la revalidación asíncrona):
//  1. temporizador de expiración del access y limpieza en disconnect
//  2. sala de sesión `session:${sid}`
//  3. revalidación (la sesión pudo revocarse durante el handshake); sin await
//  4. socket.use: retiene cada paquete hasta que `ready` se resuelva
//  5. handlers de aplicación
//  6. al resolver `ready`: desconectar si falló, o unirse a `user_${id}`
export const onConnection = (io, socket) => {
  console.log(`🔌 Cliente conectado: ${socket.id} user=${socket.user.id} sid=${socket.user.sid}`);

  const delay = Math.max(0, socket.data.accessExp * 1000 - Date.now());
  const timer = setTimeout(() => socket.disconnect(true), delay);
  timer.unref?.();
  socket.on('disconnect', () => {
    clearTimeout(timer);
    console.log(`❌ Cliente desconectado: ${socket.id}`);
  });

  socket.join(`session:${socket.user.sid}`);

  const ready = SessionService.validateAccess(socket.data.accessToken).then(
    () => true,
    () => false
  );

  socket.use(async (_packet, next) => {
    if (await ready) next();
  });

  chatSocket(io, socket);
  requestSocket(io, socket);
  notificationSocket(io, socket);
  locationSocket(io, socket);

  ready.then((ok) => {
    if (!socket.connected) return;
    if (!ok) {
      socket.disconnect(true);
      return;
    }
    socket.join(`user_${socket.user.id}`);
  });
};

export default function initSockets(server) {
  const io = new Server(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
      transports: ['websocket'],
    },
  });

  _io = io;
  console.log('🟢 Socket.IO inicializado');

  io.use(authenticateHandshake);
  io.on('connection', (socket) => onConnection(io, socket));

  // El servicio revoca; este componente desconecta. La rotación del refresh NO desconecta.
  SessionService.registerRevocationListener(({ sid }) => disconnectSession(sid));
}
