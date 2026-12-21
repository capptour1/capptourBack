-- =============================================================================
-- Migración 001. Fase 1: auth.sesiones para Access Token + Refresh Token.
-- Una sola migración, transaccional. NO ejecutada por el desarrollo de la Fase 1.
--
-- Esquema de partida: dump capptour-schema.sql (la base viva, Neon, no se pudo
-- consultar). Ver supuestos en .agents/tasks/fase1-sesiones-informe.md.
--
-- Decisiones:
--  * La columna física `token` NO se renombra. El modelo Sequelize la expone
--    como `refresh_token_hash` (field: 'token').
--  * Transición: hoy `token` guarda el hash SHA-256 del JWT de login. En la
--    Fase 2 guardará el hash del refresh token. Las filas existentes NO se
--    convierten ni se rellenan: sus hashes no corresponden a ningún refresh
--    token y nunca coincidirán con uno. Siguen siendo sesiones válidas para el
--    login actual.
--  * Se permiten varias sesiones por usuario (cada una con su `id` = sid).
--  * motivo_revocacion (varchar(20)) se valida en el backend
--    (logout | reuse | all). Sin ENUM ni CHECK.
--
-- Orden de despliegue: ejecutar este script y luego desplegar el código. El
-- código anterior sigue funcionando con la tabla migrada.
-- Re-ejecutable: usa IF [NOT] EXISTS y solo elimina el índice si es UNIQUE.
-- =============================================================================
BEGIN;

-- 1. Varias sesiones por usuario: el índice UNIQUE sobre id_usuario pasa a ser
--    un índice no único (consulta/revocación por usuario).
--    Solo se elimina si existe en auth.sesiones y es UNIQUE (catálogo
--    pg_index). Si ya es no único se conserva: una segunda ejecución no lo
--    reconstruye.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class ic ON ic.oid = i.indexrelid
        JOIN pg_class tc ON tc.oid = i.indrelid
        JOIN pg_namespace n ON n.oid = tc.relnamespace
        WHERE n.nspname = 'auth'
          AND tc.relname = 'sesiones'
          AND ic.relname = 'idx_sesiones_usuario'
          AND i.indisunique
    ) THEN
        DROP INDEX auth.idx_sesiones_usuario;
    END IF;
END
$$;
CREATE INDEX IF NOT EXISTS idx_sesiones_usuario
    ON auth.sesiones USING btree (id_usuario);

-- 2. Columnas nuevas. Todas NULL: no requieren relleno de filas existentes.
ALTER TABLE auth.sesiones
    ADD COLUMN IF NOT EXISTS refresh_hash_anterior character(64),
    ADD COLUMN IF NOT EXISTS ultimo_uso_en         timestamp without time zone,
    ADD COLUMN IF NOT EXISTS revocado_en           timestamp without time zone,
    ADD COLUMN IF NOT EXISTS motivo_revocacion     character varying(20);

-- 3. Documentación de la columna reutilizada.
COMMENT ON COLUMN auth.sesiones.token IS
    'Hash SHA-256 (hex) del token de la sesión. Hasta la Fase 2: hash del JWT de login. Desde la Fase 2: hash del refresh token vigente (atributo refresh_token_hash del modelo).';
COMMENT ON COLUMN auth.sesiones.refresh_hash_anterior IS
    'Hash del refresh token inmediatamente anterior (detección de reutilización, Fase 2).';
COMMENT ON COLUMN auth.sesiones.motivo_revocacion IS
    'logout | reuse | all. Validado por el backend.';

-- Sin cambios (ya existen y bastan):
--   * PK sesiones_pkey (id)                  -> consulta por sid.
--   * UNIQUE idx_sesiones_token (token)      -> unicidad del hash del token.
--   * FK sesiones_id_usuario_fkey ON DELETE CASCADE.

COMMIT;

-- Reversión (solo si ningún usuario tiene más de una sesión):
-- BEGIN;
-- ALTER TABLE auth.sesiones
--     DROP COLUMN IF EXISTS motivo_revocacion,
--     DROP COLUMN IF EXISTS revocado_en,
--     DROP COLUMN IF EXISTS ultimo_uso_en,
--     DROP COLUMN IF EXISTS refresh_hash_anterior;
-- DROP INDEX IF EXISTS auth.idx_sesiones_usuario;
-- CREATE UNIQUE INDEX idx_sesiones_usuario ON auth.sesiones USING btree (id_usuario);
-- COMMIT;
