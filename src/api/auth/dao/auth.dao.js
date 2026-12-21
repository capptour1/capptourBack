import sequelize, { Models } from '../../../models/index.js';
import { QueryTypes } from 'sequelize';
import bcrypt from 'bcrypt';
import { MOTIVOS_REVOCACION } from '../../../models/auth.sesiones.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const start_transaction = () => {
  return sequelize.transaction({ autocommit: false });
};

// ─── Email / password ─────────────────────────────────────────────────────────

const check_email_exists = async (email) => {
  try {
    const result = await sequelize.query(
      `SELECT id FROM auth.usuarios WHERE trim(lower(email)) = trim(lower(:email));`,
      { replacements: { email }, type: QueryTypes.SELECT }
    );
    return result.length > 0;
  } catch (error) {
    console.error('Error checking email existence:', error);
    throw new Error('Error al verificar la existencia del email');
  }
};

const find_user_by_email = async (email) => {
  try {
    const result = await sequelize.query(
      `SELECT * FROM auth.usuarios WHERE trim(lower(email)) = trim(lower(:email));`,
      { replacements: { email }, type: QueryTypes.SELECT }
    );
    return result.length > 0 ? result[0] : null;
  } catch (error) {
    console.error('Error finding user by email:', error);
    throw new Error('Error al buscar el usuario por email');
  }
};

const find_user_by_id = async (userId) => {
  const result = await sequelize.query(
    `SELECT * FROM auth.usuarios WHERE id = :userId`,
    { replacements: { userId }, type: QueryTypes.SELECT }
  );
  return result[0] || null;
};

const verify_password = async (plainPassword, storedPassword, userId) => {
  try {
    // Caso 1: password ya hasheada con bcrypt
    if (/^\$2[aby]\$/.test(storedPassword)) {
      return await bcrypt.compare(plainPassword, storedPassword);
    }

    // Caso 2: password legacy en texto plano → migrar automáticamente
    if (plainPassword === storedPassword) {
      console.log('⚠️  Password legacy detectada → migrando...');
      const newHashedPassword = await bcrypt.hash(plainPassword, 10);
      await sequelize.query(
        `UPDATE auth.usuarios SET password = :newPassword WHERE id = :userId`,
        { replacements: { newPassword: newHashedPassword, userId } }
      );
      console.log('✅ Password migrada correctamente');
      return true;
    }

    return false;
  } catch (error) {
    console.error('Error verifying password:', error);
    throw new Error('Error al verificar la contraseña');
  }
};

const update_password = async (userId, password) => {
  const hashedPassword = await bcrypt.hash(password, 10);
  await sequelize.query(
    `UPDATE auth.usuarios SET password = :password WHERE id = :userId`,
    { replacements: { password: hashedPassword, userId }, type: QueryTypes.UPDATE }
  );
};

// ─── Social login ─────────────────────────────────────────────────────────────

/**
 * Busca un usuario por su proveedor_id (Google sub / Apple sub).
 * Se usa en logins posteriores al primero para evitar crear duplicados.
 */
const find_user_by_provider = async (provider, providerId) => {
  try {
    const result = await sequelize.query(
      `SELECT * FROM auth.usuarios
       WHERE proveedor_auth = :provider AND proveedor_id = :providerId`,
      { replacements: { provider, providerId }, type: QueryTypes.SELECT }
    );
    return result.length > 0 ? result[0] : null;
  } catch (error) {
    console.error('Error finding user by provider:', error);
    throw new Error('Error al buscar el usuario por proveedor');
  }
};

/**
 * Crea un usuario nuevo que se registra por primera vez con social login.
 * No tiene password local.
 */
const register_social_user = async (name, email, provider, providerId, transaction) => {
  try {
    const result = await sequelize.query(
      `INSERT INTO auth.usuarios (nombre_completo, email, proveedor_auth, proveedor_id, tipo_usuario)
       VALUES (:name, :email, :provider, :providerId, 3)
       RETURNING *;`,
      {
        replacements: { name, email, provider, providerId },
        type: QueryTypes.INSERT,
        transaction
      }
    );
    return result[0][0];
  } catch (error) {
    console.error('Error registering social user:', error);
    throw new Error('Error al registrar el usuario con social login');
  }
};

/**
 * Vincula un proveedor social a una cuenta existente (tenía cuenta local con ese email).
 */
const link_provider_to_user = async (userId, provider, providerId) => {
  try {
    await sequelize.query(
      `UPDATE auth.usuarios
       SET proveedor_auth = :provider, proveedor_id = :providerId
       WHERE id = :userId`,
      { replacements: { userId, provider, providerId }, type: QueryTypes.UPDATE }
    );
  } catch (error) {
    console.error('Error linking provider to user:', error);
    throw new Error('Error al vincular el proveedor al usuario');
  }
};

// ─── Registro ─────────────────────────────────────────────────────────────────

const register_client = async (name, email, password, transaction) => {
  try {
    console.log('Register client DAO called');
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await sequelize.query(
      `INSERT INTO auth.usuarios (nombre_completo, email, password, tipo_usuario)
       VALUES (:name, :email, :password, 3)
       RETURNING *;`,
      {
        replacements: { name, email, password: hashedPassword },
        type: QueryTypes.INSERT,
        transaction
      }
    );
    return result[0][0];
  } catch (error) {
    console.error('Error registering client:', error);
    throw new Error('Error al registrar el cliente');
  }
};

const register_user_photographer = async (name, email, password, transaction) => {
  try {
    console.log('Register photographer user DAO called');
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await sequelize.query(
      `INSERT INTO auth.usuarios (nombre_completo, email, password, tipo_usuario)
       VALUES (:name, :email, :password, 5)
       RETURNING *;`,
      {
        replacements: { name, email, password: hashedPassword },
        type: QueryTypes.INSERT,
        transaction
      }
    );
    return result[0][0];
  } catch (error) {
    console.error('Error registering photographer user:', error);
    throw new Error('Error al registrar el fotógrafo');
  }
};

const register_photographer_v2 = async (user_id, experience_id, rol_id, transaction) => {
  try {
    const result = await sequelize.query(
      `INSERT INTO fotografo.fotografos (id_usuario, id_experiencia, id_rol)
       VALUES (:user_id, :experience_id, :rol_id)
       RETURNING *;`,
      {
        replacements: { user_id, experience_id, rol_id },
        type: QueryTypes.INSERT,
        transaction
      }
    );
    return result[0][0];
  } catch (error) {
    console.error('Error registering photographer:', error);
    throw new Error('Error al registrar el fotógrafo');
  }
};

const register_services_v2 = async (service, transaction) => {
  try {
    const result = await sequelize.query(
      `INSERT INTO fotografo.servicios
         (id_fotografo, nombre, descripcion, precio_hora, id_moneda, editadas, no_editadas)
       VALUES
         (:photographer_id, :name, :description, :price_hour, :currency_id, :edited_photos, :unedited_photos)
       RETURNING *;`,
      {
        replacements: {
          photographer_id: service.id_fotografo,
          name: service.nombre,
          description: service.descripcion,
          price_hour: service.precio_hora,
          currency_id: service.id_moneda,
          edited_photos: service.editadas,
          unedited_photos: service.no_editadas
        },
        type: QueryTypes.INSERT,
        transaction
      }
    );
    return result[0][0];
  } catch (error) {
    console.error('Error registering services:', error);
    throw new Error('Error al registrar los servicios');
  }
};

const register_gallery_images_v2 = async (imagesData, transaction) => {
  try {
    for (const item of imagesData) {
      await sequelize.query(
        `INSERT INTO fotografo.imagen_servicio (id_servicio, url_imagen, url_thumbnail, nombre, mime_type, tamano)
         VALUES (:id_servicio, :url_imagen, :url_thumbnail, :nombre, :mime_type, :tamano)`,
        {
          replacements: {
            id_servicio:   item.id_servicio,
            url_imagen:    item.url_imagen,
            url_thumbnail: item.url_thumbnail,
            nombre:        item.nombre    || null,
            mime_type:     item.mime_type || 'image/jpeg',
            tamano:        item.tamano    || null,
          },
          type: QueryTypes.INSERT,
          transaction
        }
      );
    }
  } catch (error) {
    console.error('Error registering gallery images:', error);
    throw new Error('Error al registrar las imágenes de la galería');
  }
};

// ─── Fotógrafo ────────────────────────────────────────────────────────────────

const find_photographer_by_user_id = async (user_id) => {
  try {
    const result = await sequelize.query(
      `SELECT * FROM fotografo.fotografos WHERE id_usuario = cast(:user_id AS int);`,
      { replacements: { user_id }, type: QueryTypes.SELECT }
    );
    return result.length > 0 ? result[0] : null;
  } catch (error) {
    console.error('Error finding photographer by user ID:', error);
    throw new Error('Error al buscar el fotógrafo por ID de usuario');
  }
};

// ─── Sesiones ─────────────────────────────────────────────────────────────────

const reserveSessionId = async (transaction) => {
  const result = await sequelize.query(
    "SELECT nextval('auth.sesiones_id_seq') as session_id",
    { transaction, type: QueryTypes.SELECT }
  );
  return result[0].session_id;
};

// Longitud máxima de auth.sesiones.dispositivo (varchar(100)).
const DEVICE_MAX_LENGTH = 100;

// El user-agent es solo descriptivo: se recorta para que un valor largo
// no cause error de inserción.
const trimDevice = (device) =>
  device ? String(device).slice(0, DEVICE_MAX_LENGTH) : null;

// Fechas con el reloj de PostgreSQL (hallazgo L-3 de Fase 1: defaultValue NOW de
// Sequelize usa el reloj de Node). Estrategia única: literales de Sequelize en
// Models.Sesiones.create/update. Las columnas son timestamp sin zona (UTC).
const AHORA_PG = "timezone('UTC', now())";

// Expiración = ahora de PostgreSQL + ttlDays. ttlDays se valida como entero
// para poder interpolarlo en el literal sin riesgo de inyección.
const expiraPg = (ttlDays) => {
  if (!Number.isInteger(ttlDays) || ttlDays < 1 || ttlDays > 365) {
    throw new Error('ttlDays inválido');
  }
  return sequelize.literal(`${AHORA_PG} + interval '${ttlDays} days'`);
};

// `token` es el valor que se persiste en la columna física `token`
// (atributo refresh_token_hash del modelo): SHA-256 del secreto del refresh.
// Varias sesiones por usuario son válidas: cada una tiene su propio id (sid).
// creado_en, ultimo_uso_en y expira_en los calcula PostgreSQL.
const createSession = async (
  sessionId,
  userId,
  token,
  ttlDays,
  provider,
  device,
  ip,
  transaction
) => {
  const expira = expiraPg(ttlDays);
  await Models.Sesiones.create(
    {
      id: sessionId,
      id_usuario: userId,
      refresh_token_hash: token,
      proveedor: provider,
      dispositivo: trimDevice(device),
      ip,
      creado_en: sequelize.literal(AHORA_PG),
      ultimo_uso_en: sequelize.literal(AHORA_PG),
      expira_en: expira,
      activo: true,
    },
    { transaction }
  );
};

// Revoca únicamente la sesión activa `sessionId` del usuario. No toca otras sesiones
// ni sobrescribe los datos de una revocación previa.
const invalidateSessionBySid = async (
  sessionId,
  userId,
  motivo = 'logout',
  transaction
) => {
  // Solo logout | reuse | all. null y '' se rechazan (isIn del modelo no valida null).
  if (!MOTIVOS_REVOCACION.includes(motivo)) {
    throw new Error('Motivo de revocación inválido');
  }
  const [affected] = await Models.Sesiones.update(
    {
      activo: false,
      revocado_en: sequelize.literal(AHORA_PG),
      motivo_revocacion: motivo,
    },
    { where: { id: sessionId, id_usuario: userId, activo: true }, transaction }
  );
  return affected;
};

const getSessionById = async (sessionId) => {
  return Models.Sesiones.findAll({
    attributes: ['id', 'id_usuario', 'activo', 'expira_en'],
    where: { id: sessionId },
    raw: true,
  });
};

// `vigente` lo calcula PostgreSQL (expira_en > ahora); nunca se compara en Node.
const vigenteAttr = () => [
  sequelize.literal(`"expira_en" > ${AHORA_PG}`),
  'vigente',
];

const findSessionBySid = async (sessionId, userId) => {
  return Models.Sesiones.findOne({
    attributes: ['id', 'id_usuario', 'activo', vigenteAttr()],
    where: { id: sessionId, id_usuario: userId },
    raw: true,
  });
};

// Lectura con bloqueo de fila (SELECT ... FOR UPDATE). Requiere transacción.
const findSessionForUpdate = async (sessionId, transaction) => {
  return Models.Sesiones.findOne({
    attributes: [
      'id',
      'id_usuario',
      'refresh_token_hash',
      'refresh_hash_anterior',
      'activo',
      vigenteAttr(),
    ],
    where: { id: sessionId },
    lock: transaction.LOCK.UPDATE,
    transaction,
    raw: true,
  });
};

// Rotación condicional: solo si la sesión sigue activa y el hash vigente es el
// esperado. Devuelve el número de filas afectadas.
const rotateRefresh = async (
  { sessionId, expectedHash, newHash, ttlDays },
  transaction
) => {
  const [affected] = await Models.Sesiones.update(
    {
      refresh_hash_anterior: expectedHash,
      refresh_token_hash: newHash,
      expira_en: expiraPg(ttlDays),
      ultimo_uso_en: sequelize.literal(AHORA_PG),
    },
    {
      where: { id: sessionId, activo: true, refresh_token_hash: expectedHash },
      transaction,
    }
  );
  return affected;
};

// Solo id y tipo_usuario (find_user_by_id trae password y no admite transacción).
const findUserTypeById = async (userId, transaction) => {
  const rows = await sequelize.query(
    'SELECT id, tipo_usuario FROM auth.usuarios WHERE id = :userId',
    { replacements: { userId }, type: QueryTypes.SELECT, transaction }
  );
  return rows[0] ?? null;
};

// ─── Exports ──────────────────────────────────────────────────────────────────

export default {
  start_transaction,

  // email / password
  check_email_exists,
  find_user_by_email,
  find_user_by_id,
  verify_password,
  update_password,

  // social login
  find_user_by_provider,
  register_social_user,
  link_provider_to_user,

  // registro
  register_client,
  register_user_photographer,
  register_photographer_v2,
  register_services_v2,
  register_gallery_images_v2,

  // fotógrafo
  find_photographer_by_user_id,

  // sesiones
  reserveSessionId,
  createSession,
  invalidateSessionBySid,
  findSessionBySid,
  getSessionById,
  findSessionForUpdate,
  rotateRefresh,
  findUserTypeById,
};
