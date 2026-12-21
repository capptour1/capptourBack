// Pruebas de sesiones (Fase 1) que NO requieren PostgreSQL. Ejecutar con:
//   node --test src/api/auth/dao/auth.sesiones.offline.test.js
// Importar models/index.js crea la instancia de Sequelize sin conectar.
// Las operaciones del modelo se sustituyen con mock de node:test.
import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sequelize, { Models } from '../../../models/index.js';
import { MOTIVOS_REVOCACION } from '../../../models/auth.sesiones.js';
import AuthDAO from './auth.dao.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION_SQL = fs.readFileSync(
  path.resolve(__dirname, '../../../../db/migrations/001_auth_sesiones_refresh_token.sql'),
  'utf8'
);
// SQL sin comentarios de línea, para inspeccionar solo sentencias.
const SQL = MIGRATION_SQL.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join('\n');

const Sesiones = Models.Sesiones;
const attrs = Sesiones.rawAttributes;
const future = () => new Date(Date.now() + 86400000);

// Columnas de auth.sesiones según capptour-schema.sql (antes de la migración).
// Tipos escritos con la misma sintaxis que usa la migración; nullable según el DDL.
const BASELINE = {
  id: { sql: 'integer', nullable: false },
  id_usuario: { sql: 'integer', nullable: false },
  token: { sql: 'text', nullable: false },
  proveedor: { sql: 'character varying(20)', nullable: false },
  dispositivo: { sql: 'character varying(100)', nullable: true },
  ip: { sql: 'character varying(45)', nullable: true },
  creado_en: { sql: 'timestamp without time zone', nullable: true },
  expira_en: { sql: 'timestamp without time zone', nullable: false },
  activo: { sql: 'boolean', nullable: true },
};
const TS_SQL = 'timestamp without time zone';
// Traduce un tipo SQL de PostgreSQL a lo que devuelve `type.toSql()` de Sequelize
// solo para los tipos con equivalencia exacta. Devuelve null para timestamp: no se
// declara equivalente a DataTypes.DATE (ver prueba de timestamps).
const toSequelizeSql = (sql) => {
  let m;
  if (sql === TS_SQL) return null;
  if ((m = sql.match(/^character varying\((\d+)\)$/))) return `VARCHAR(${m[1]})`;
  if ((m = sql.match(/^character\((\d+)\)$/))) return `CHAR(${m[1]})`;
  if (['integer', 'text', 'boolean'].includes(sql)) return sql.toUpperCase();
  throw new Error(`Tipo SQL sin traducción definida: ${sql}`);
};
// Atributo del modelo por nombre físico de columna (field).
const attrByField = (col) => Object.values(attrs).find((a) => a.field === col);

describe('modelo Sesiones (sin BD)', () => {
  it('mapea refresh_token_hash a la columna física token', () => {
    assert.equal(attrs.refresh_token_hash.field, 'token');
    assert.equal(attrs.refresh_token_hash.allowNull, false);
    assert.equal(attrs.token, undefined);
    assert.equal(Sesiones.tableName, 'sesiones');
    assert.equal(sequelize.models.Sesiones, Sesiones);
  });


  it('motivo_revocacion admite solo logout, reuse y all', async () => {
    assert.deepEqual(MOTIVOS_REVOCACION, ['logout', 'reuse', 'all']);
    const base = { id_usuario: 1, refresh_token_hash: 'h', expira_en: future() };
    for (const m of [...MOTIVOS_REVOCACION, null]) {
      await Sesiones.build({ ...base, motivo_revocacion: m }).validate();
    }
    for (const m of ['password', 'otro', '']) {
      await assert.rejects(
        Sesiones.build({ ...base, motivo_revocacion: m }).validate(),
        { name: 'SequelizeValidationError' }
      );
    }
  });
});

describe('coherencia modelo y migración SQL (sin BD)', () => {
  // Columnas añadidas por la migración: { sql: tipo declarado, nullable }.
  // Nullable = la definición no incluye NOT NULL.
  const added = Object.fromEntries(
    [...SQL.matchAll(/ADD COLUMN IF NOT EXISTS\s+(\w+)\s+([^,;\n]+)/g)].map((m) => {
      const def = m[2].trim();
      return [m[1], { sql: def.replace(/\s+NOT NULL$/i, ''), nullable: !/NOT NULL/i.test(def) }];
    })
  );
  const declared = { ...BASELINE, ...added };
  const tsCols = () => Object.entries(declared).filter(([, d]) => d.sql === TS_SQL).map(([c]) => c);

  it('las columnas físicas del modelo (field) coinciden con base + añadidas', () => {
    const physical = Object.values(attrs).map((a) => a.field).sort();
    assert.deepEqual(physical, Object.keys(declared).sort());
    assert.deepEqual(Object.keys(added).sort(),
      ['motivo_revocacion', 'refresh_hash_anterior', 'revocado_en', 'ultimo_uso_en']);
  });

  it('allowNull del modelo coincide con la nulabilidad declarada (base y añadidas)', () => {
    for (const [col, { nullable }] of Object.entries(declared)) {
      assert.equal(attrByField(col).allowNull, nullable, `allowNull de ${col}`);
    }
  });

  it('tipos no temporales: type.toSql() del modelo = tipo SQL declarado (base y añadidas)', () => {
    const checked = [];
    for (const [col, { sql }] of Object.entries(declared)) {
      const expected = toSequelizeSql(sql);
      if (expected === null) continue;
      assert.equal(attrByField(col).type.toSql(), expected, `tipo de ${col}`);
      checked.push(col);
    }
    // Solo se omiten las columnas timestamp (ver prueba siguiente).
    assert.deepEqual([...checked, ...tsCols()].sort(), Object.keys(declared).sort());
  });

  it('timestamps: el SQL declara timestamp sin zona y el modelo usa DataTypes.DATE (NO se declaran equivalentes)', () => {
    // Sequelize genera TIMESTAMP WITH TIME ZONE para DATE en PostgreSQL. La migración y
    // el esquema base usan timestamp without time zone. Esta prueba solo fija ambos
    // hechos; la equivalencia real (lectura/escritura sin desfase) solo la comprueba
    // la suite con PostgreSQL (auth.sesiones.test.js), que NO se ejecuta aquí.
    assert.deepEqual(tsCols().sort(), ['creado_en', 'expira_en', 'revocado_en', 'ultimo_uso_en']);
    for (const col of tsCols()) {
      assert.equal(attrByField(col).type.key, 'DATE', `tipo Sequelize de ${col}`);
      assert.equal(attrByField(col).type.toSql(), 'TIMESTAMP WITH TIME ZONE', `toSql de ${col}`);
    }
  });

  it('elimina el UNIQUE sobre id_usuario solo si existe y es UNIQUE, y crea un índice no único', () => {
    assert.doesNotMatch(SQL, /DROP INDEX IF EXISTS/i);
    assert.match(SQL, /DO \$\$[\s\S]*?pg_index[\s\S]*?nspname = 'auth'[\s\S]*?tc\.relname = 'sesiones'[\s\S]*?ic\.relname = 'idx_sesiones_usuario'[\s\S]*?i\.indisunique[\s\S]*?DROP INDEX auth\.idx_sesiones_usuario;[\s\S]*?END IF;[\s\S]*?\$\$;/);
    assert.match(SQL, /CREATE INDEX IF NOT EXISTS idx_sesiones_usuario\s+ON auth\.sesiones USING btree \(id_usuario\);/);
    assert.doesNotMatch(SQL, /CREATE UNIQUE INDEX/i);
  });

  it('conserva la columna token, la unicidad del hash y no usa ENUM ni CHECK', () => {
    assert.doesNotMatch(SQL, /RENAME/i);
    assert.doesNotMatch(SQL, /DROP COLUMN/i);
    assert.doesNotMatch(SQL, /idx_sesiones_token/);
    assert.doesNotMatch(SQL, /CREATE TYPE|ENUM|CHECK/i);
    assert.doesNotMatch(SQL, /UPDATE\s|DELETE\s/i);
  });

  it('es una única transacción', () => {
    assert.equal((SQL.match(/^BEGIN;/gm) || []).length, 1);
    assert.equal((SQL.match(/^COMMIT;/gm) || []).length, 1);
  });
});

describe('DAO de sesiones (sin BD, modelo simulado)', () => {
  afterEach(() => mock.restoreAll());

  it('createSession persiste con el modelo, sin restricción de sesión única', async () => {
    const create = mock.method(Sesiones, 'create', async () => ({}));
    const exp = future();
    const tx = {};
    await AuthDAO.createSession(10, 7, 'hash-a', exp, 'local', 'Pixel', '1.1.1.1', tx);
    await AuthDAO.createSession(11, 7, 'hash-b', exp, 'google', 'iPhone', '2.2.2.2');
    assert.equal(create.mock.callCount(), 2);
    assert.deepEqual(create.mock.calls[0].arguments, [
      {
        id: 10, id_usuario: 7, refresh_token_hash: 'hash-a', proveedor: 'local',
        dispositivo: 'Pixel', ip: '1.1.1.1', expira_en: exp, activo: true,
      },
      { transaction: tx },
    ]);
    assert.equal(create.mock.calls[1].arguments[0].id, 11);
  });

  it('createSession recorta dispositivo a 100 caracteres y normaliza vacío a null', async () => {
    const create = mock.method(Sesiones, 'create', async () => ({}));
    const largo = 'Mozilla/5.0 ' + 'x'.repeat(300);
    await AuthDAO.createSession(1, 7, 'h1', future(), 'local', largo, null);
    await AuthDAO.createSession(2, 7, 'h2', future(), 'local', undefined, null);
    await AuthDAO.createSession(3, 7, 'h3', future(), 'local', '', null);
    const dev = create.mock.calls.map((c) => c.arguments[0].dispositivo);
    assert.equal(dev[0].length, 100);
    assert.equal(dev[0], largo.slice(0, 100));
    assert.equal(dev[1], null);
    assert.equal(dev[2], null);
  });

  it('invalidateSessionBySid actualiza solo la fila (sid, usuario, activa) con motivo', async () => {
    const update = mock.method(Sesiones, 'update', async () => [1]);
    const n = await AuthDAO.invalidateSessionBySid(10, 7);
    assert.equal(n, 1);
    const [values, opts] = update.mock.calls[0].arguments;
    assert.equal(values.activo, false);
    assert.equal(values.motivo_revocacion, 'logout');
    assert.ok(values.revocado_en instanceof Date);
    assert.deepEqual(opts.where, { id: 10, id_usuario: 7, activo: true });
    await AuthDAO.invalidateSessionBySid(11, 7, 'reuse');
    assert.equal(update.mock.calls[1].arguments[0].motivo_revocacion, 'reuse');
  });

  it('invalidateSessionBySid acepta logout, reuse y all', async () => {
    const update = mock.method(Sesiones, 'update', async () => [1]);
    for (const m of ['logout', 'reuse', 'all']) {
      assert.equal(await AuthDAO.invalidateSessionBySid(10, 7, m), 1);
    }
    assert.deepEqual(update.mock.calls.map((c) => c.arguments[0].motivo_revocacion), ['logout', 'reuse', 'all']);
  });

  it('invalidateSessionBySid usa logout cuando el motivo se omite (undefined)', async () => {
    const update = mock.method(Sesiones, 'update', async () => [1]);
    await AuthDAO.invalidateSessionBySid(10, 7, undefined);
    assert.equal(update.mock.calls[0].arguments[0].motivo_revocacion, 'logout');
  });

  it('invalidateSessionBySid rechaza null, cadena vacía y valores no permitidos sin llamar a update', async () => {
    const update = mock.method(Sesiones, 'update', async () => [1]);
    for (const m of [null, '', 'password', 'LOGOUT', 0, false]) {
      await assert.rejects(
        AuthDAO.invalidateSessionBySid(10, 7, m),
        { message: 'Motivo de revocación inválido' },
        `motivo ${JSON.stringify(m)}`
      );
    }
    assert.equal(update.mock.callCount(), 0);
  });

  it('findSessionBySid y getSessionById consultan por sid', async () => {
    const findOne = mock.method(Sesiones, 'findOne', async () => null);
    const findAll = mock.method(Sesiones, 'findAll', async () => []);
    assert.equal(await AuthDAO.findSessionBySid(10, 7), null);
    assert.deepEqual(findOne.mock.calls[0].arguments[0].where, { id: 10, id_usuario: 7 });
    await AuthDAO.getSessionById(10);
    assert.deepEqual(findAll.mock.calls[0].arguments[0].where, { id: 10 });
  });
});
