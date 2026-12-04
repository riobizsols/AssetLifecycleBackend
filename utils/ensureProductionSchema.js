/**
 * Ensure Production / OEE tables exist (idempotent).
 * tblShifts, tblProductionLine, tblProductionLineAsset, tblMachAvail, tblProductionData
 */

const PRODUCTION_SCHEMA_LOCK_KEY = 87201404;

const inflightByPool = new WeakMap();
const readyByPool = new WeakMap();

function isBenignSchemaRace(err) {
  if (!err) return false;
  const msg = String(err.message || '');
  return (
    err.code === '23505' ||
    err.code === '42P07' ||
    err.code === '42710' ||
    /already exists/i.test(msg) ||
    /duplicate key/i.test(msg) ||
    /pg_type_typname_nsp_index/i.test(msg)
  );
}

async function safeQuery(dbPool, sql, params) {
  try {
    return await dbPool.query(sql, params);
  } catch (err) {
    if (isBenignSchemaRace(err)) {
      return { rows: [], rowCount: 0, ignored: true };
    }
    throw err;
  }
}

const AUDIT_COLUMNS = `
      created_by    character varying(50),
      created_on    timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
      changed_by    character varying(50),
      changed_on    timestamp without time zone`;

const PRODUCTION_TABLES = [
  'tblShifts',
  'tblProductionLine',
  'tblProductionLineAsset',
  'tblMachAvail',
  'tblProductionData',
];

const CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "tblShifts" (
      shift_id          character varying(50) PRIMARY KEY,
      shift_name        character varying(100) NOT NULL,
      shift_start_time  time without time zone NOT NULL,
      shift_end_time    time without time zone NOT NULL,
      org_id            character varying(50),
      int_status        integer DEFAULT 1,
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblProductionLine" (
      line_id       character varying(50) PRIMARY KEY,
      line_name     character varying(150) NOT NULL,
      description   text,
      org_id        character varying(50),
      int_status    integer DEFAULT 1,
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblProductionLineAsset" (
      pla_id      character varying(50) PRIMARY KEY,
      line_id     character varying(50) NOT NULL,
      asset_id    character varying(50) NOT NULL,
      sequence    integer DEFAULT 1,
      org_id      character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblMachAvail" (
      machaval_id   character varying(50) PRIMARY KEY,
      asset_id      character varying(50) NOT NULL,
      break_start   timestamp without time zone NOT NULL,
      break_end     timestamp without time zone,
      reason        character varying(255),
      source_ref    character varying(50),
      org_id        character varying(50),
      ${AUDIT_COLUMNS}
    )`,

  `CREATE TABLE IF NOT EXISTS "tblProductionData" (
      pd_id               character varying(50) PRIMARY KEY,
      asset_id            character varying(50) NOT NULL,
      prod_date           date NOT NULL,
      shift_id            character varying(50),
      ideal_cycle_time    numeric(18,3),
      target_prod         numeric(18,3),
      actual_prod         numeric(18,3),
      defective_prod      numeric(18,3) DEFAULT 0,
      org_id              character varying(50),
      ${AUDIT_COLUMNS}
    )`,
];

const FOREIGN_KEYS = [
  {
    name: 'fk_tblProductionLineAsset_line',
    sql: `ALTER TABLE "tblProductionLineAsset" ADD CONSTRAINT fk_tblProductionLineAsset_line
      FOREIGN KEY (line_id) REFERENCES "tblProductionLine"(line_id) ON UPDATE CASCADE ON DELETE CASCADE`,
  },
  {
    name: 'fk_tblProductionLineAsset_asset',
    sql: `ALTER TABLE "tblProductionLineAsset" ADD CONSTRAINT fk_tblProductionLineAsset_asset
      FOREIGN KEY (asset_id) REFERENCES "tblAssets"(asset_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblMachAvail_asset',
    sql: `ALTER TABLE "tblMachAvail" ADD CONSTRAINT fk_tblMachAvail_asset
      FOREIGN KEY (asset_id) REFERENCES "tblAssets"(asset_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblProductionData_asset',
    sql: `ALTER TABLE "tblProductionData" ADD CONSTRAINT fk_tblProductionData_asset
      FOREIGN KEY (asset_id) REFERENCES "tblAssets"(asset_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
  {
    name: 'fk_tblProductionData_shift',
    sql: `ALTER TABLE "tblProductionData" ADD CONSTRAINT fk_tblProductionData_shift
      FOREIGN KEY (shift_id) REFERENCES "tblShifts"(shift_id) ON UPDATE CASCADE ON DELETE RESTRICT`,
  },
];

const ALTER_STATEMENTS = [
  // Open CBM breaks: break_end is null until condition returns to normal
  `ALTER TABLE "tblMachAvail" ALTER COLUMN break_end DROP NOT NULL`,
  `ALTER TABLE "tblMachAvail" ADD COLUMN IF NOT EXISTS source_ref character varying(50)`,
];

const INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_tblMachAvail_asset_time ON "tblMachAvail"(asset_id, break_start, break_end)`,
  `CREATE INDEX IF NOT EXISTS idx_tblMachAvail_open_source ON "tblMachAvail"(org_id, source_ref) WHERE break_end IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_tblProductionData_asset_date ON "tblProductionData"(asset_id, prod_date)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_tblProductionData_asset_date_shift
     ON "tblProductionData"(asset_id, prod_date, COALESCE(shift_id, ''))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_tblProductionLineAsset_line_asset
     ON "tblProductionLineAsset"(line_id, asset_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblProductionLine_org ON "tblProductionLine"(org_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tblShifts_org ON "tblShifts"(org_id)`,
];

async function ensureProductionSchema(dbPool) {
  if (!dbPool || typeof dbPool.query !== 'function') {
    throw new Error('ensureProductionSchema requires a db pool/client with .query()');
  }

  // Additive ALTERs always run so open-break columns apply even if this pool was
  // already marked ready earlier in the process lifetime.
  for (const sql of ALTER_STATEMENTS) {
    await safeQuery(dbPool, sql);
  }

  if (readyByPool.get(dbPool)) return { skipped: true };
  const inflight = inflightByPool.get(dbPool);
  if (inflight) return inflight;

  const run = (async () => {
    await safeQuery(dbPool, `SELECT pg_advisory_lock($1)`, [PRODUCTION_SCHEMA_LOCK_KEY]);
    try {
      for (const sql of CREATE_STATEMENTS) {
        await safeQuery(dbPool, sql);
      }
      for (const sql of ALTER_STATEMENTS) {
        await safeQuery(dbPool, sql);
      }
      for (const fk of FOREIGN_KEYS) {
        await safeQuery(dbPool, fk.sql);
      }
      for (const sql of INDEXES) {
        await safeQuery(dbPool, sql);
      }
      readyByPool.set(dbPool, true);
      return { ok: true };
    } finally {
      await safeQuery(dbPool, `SELECT pg_advisory_unlock($1)`, [PRODUCTION_SCHEMA_LOCK_KEY]);
      inflightByPool.delete(dbPool);
    }
  })();

  inflightByPool.set(dbPool, run);
  return run;
}

module.exports = {
  PRODUCTION_TABLES,
  ensureProductionSchema,
};
