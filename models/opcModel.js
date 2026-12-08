/**
 * OPC / condition monitoring master data
 *   tblAssetComponents, tblOpcServers, tblOpcTags, tblCompTags
 */
const { getDbFromContext } = require('../utils/dbContext');
const { generateCustomId, generateCustomIdForClient } = require('../utils/idGenerator');

const getDb = () => getDbFromContext();

const DATA_TYPES = ['SHORT', 'LONG', 'REAL4', 'REAL8', 'BOOLEAN', 'STRING'];
const TAG_TYPES = ['Counter', 'Measurement', 'Status'];

const clean = (v) => (typeof v === 'string' ? v.trim() : v);

// ---------- Components ----------

exports.listComponents = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT c.comp_id, c.asset_id, a.text AS asset_name, c.comp_name, c.created_on, c.changed_on
       FROM "tblAssetComponents" c
       JOIN "tblAssets" a ON a.asset_id = c.asset_id
      WHERE c.org_id = $1 AND COALESCE(c.int_status, 1) = 1
      ORDER BY a.text, c.comp_name`,
    [orgId],
  );
  return rows;
};

exports.listAssetsWithComponents = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT a.asset_id, a.text AS asset_name, COUNT(c.comp_id)::int AS component_count
       FROM "tblAssetComponents" c
       JOIN "tblAssets" a ON a.asset_id = c.asset_id
      WHERE c.org_id = $1 AND COALESCE(c.int_status, 1) = 1
      GROUP BY a.asset_id, a.text
      ORDER BY a.text`,
    [orgId],
  );
  return rows;
};

exports.listAssetsForComponents = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT asset_id, text AS asset_name, serial_number
       FROM "tblAssets"
      WHERE org_id = $1 AND COALESCE(current_status, 'Active') <> 'SCRAPPED'
      ORDER BY text`,
    [orgId],
  );
  return rows;
};

const assertAssetInOrg = async (assetId, orgId) => {
  const { rows } = await getDb().query(
    `SELECT 1 FROM "tblAssets" WHERE asset_id = $1 AND org_id = $2`,
    [assetId, orgId],
  );
  if (!rows.length) throw new Error('Asset not found');
};

const assertComponentNameFree = async (assetId, compName, orgId, excludeCompId = null) => {
  const { rows } = await getDb().query(
    `SELECT comp_id FROM "tblAssetComponents"
      WHERE asset_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1
        AND LOWER(TRIM(comp_name)) = LOWER($3)
        AND ($4::varchar IS NULL OR comp_id <> $4::varchar)`,
    [assetId, orgId, compName, excludeCompId],
  );
  if (rows.length) throw new Error(`Component "${compName}" already exists on this asset`);
};

exports.createComponent = async ({ asset_id, comp_name, org_id, user_id }) => {
  const assetId = clean(asset_id);
  const compName = clean(comp_name);
  if (!assetId) throw new Error('Asset is required');
  if (!compName) throw new Error('Component name is required');

  await assertAssetInOrg(assetId, org_id);
  await assertComponentNameFree(assetId, compName, org_id);

  const compId = await generateCustomId('asset_component', 3);
  const { rows } = await getDb().query(
    `INSERT INTO "tblAssetComponents"
       (comp_id, asset_id, comp_name, org_id, int_status, created_by, created_on, changed_by, changed_on)
     VALUES ($1, $2, $3, $4, 1, $5, NOW(), $5, NOW())
     RETURNING *`,
    [compId, assetId, compName, org_id, user_id],
  );
  return rows[0];
};

exports.updateComponent = async (compId, { asset_id, comp_name, org_id, user_id }) => {
  const assetId = clean(asset_id);
  const compName = clean(comp_name);
  if (!assetId) throw new Error('Asset is required');
  if (!compName) throw new Error('Component name is required');

  await assertAssetInOrg(assetId, org_id);
  await assertComponentNameFree(assetId, compName, org_id, compId);

  const { rows } = await getDb().query(
    `UPDATE "tblAssetComponents"
        SET asset_id = $2, comp_name = $3, changed_by = $5, changed_on = NOW()
      WHERE comp_id = $1 AND org_id = $4 AND COALESCE(int_status, 1) = 1
      RETURNING *`,
    [compId, assetId, compName, org_id, user_id],
  );
  if (!rows.length) throw new Error('Component not found');
  return rows[0];
};

exports.deleteComponent = async (compId, { org_id, user_id }) => {
  const mapped = await getDb().query(
    `SELECT 1 FROM "tblCompTags" WHERE comp_id = $1 AND COALESCE(int_status, 1) = 1 LIMIT 1`,
    [compId],
  );
  if (mapped.rows.length) {
    throw new Error('Remove the tag mappings of this component first');
  }
  const { rows } = await getDb().query(
    `UPDATE "tblAssetComponents"
        SET int_status = 0, changed_by = $3, changed_on = NOW()
      WHERE comp_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1
      RETURNING comp_id`,
    [compId, org_id, user_id],
  );
  if (!rows.length) throw new Error('Component not found');
  return rows[0];
};

// ---------- Servers ----------

exports.listServers = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT server_id, server_name, endpoint_url, security_mode, last_seen
       FROM "tblOpcServers"
      WHERE org_id = $1 AND COALESCE(int_status, 1) = 1
      ORDER BY server_name`,
    [orgId],
  );
  return rows;
};

exports.getServer = async (serverId, orgId) => {
  const { rows } = await getDb().query(
    `SELECT server_id, server_name FROM "tblOpcServers"
      WHERE server_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1`,
    [serverId, orgId],
  );
  return rows[0] || null;
};

exports.touchServer = async (serverId, orgId) => {
  await getDb().query(
    `UPDATE "tblOpcServers" SET last_seen = NOW() WHERE server_id = $1 AND org_id = $2`,
    [serverId, orgId],
  );
};

exports.listMappedPaths = async (serverId, orgId) => {
  const { rows } = await getDb().query(
    `SELECT tag_full_path FROM "tblCompTags"
      WHERE server_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1`,
    [serverId, orgId],
  );
  return new Set(rows.map((r) => r.tag_full_path));
};

// ---------- Tags ----------

exports.listTags = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT tag_id, tag_name, data_type, unit, tag_type
       FROM "tblOpcTags"
      WHERE org_id = $1 AND COALESCE(int_status, 1) = 1
      ORDER BY tag_name`,
    [orgId],
  );
  return rows;
};

// ---------- Component ↔ tag mapping ----------

exports.listCompTags = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT ct.ct_id, ct.server_id, s.server_name, ct.comp_id, c.comp_name,
            c.asset_id, a.text AS asset_name, ct.tag_id, t.tag_name, t.data_type, t.unit, t.tag_type,
            ct.tag_full_path, ct.created_on
       FROM "tblCompTags" ct
       JOIN "tblAssetComponents" c ON c.comp_id = ct.comp_id
       JOIN "tblAssets" a ON a.asset_id = c.asset_id
       JOIN "tblOpcTags" t ON t.tag_id = ct.tag_id
       JOIN "tblOpcServers" s ON s.server_id = ct.server_id
      WHERE ct.org_id = $1 AND COALESCE(ct.int_status, 1) = 1
      ORDER BY a.text, c.comp_name, t.tag_name`,
    [orgId],
  );
  return rows;
};

const readCompTagPayload = (payload) => {
  const p = {
    serverId: clean(payload.server_id),
    compId: clean(payload.comp_id),
    tagPath: clean(payload.tag_full_path),
    tagName: clean(payload.tag_name),
    dataType: clean(payload.data_type),
    unit: clean(payload.unit) || null,
    tagType: clean(payload.tag_type),
    orgId: payload.org_id,
    userId: payload.user_id,
  };
  if (!p.serverId) throw new Error('Server is required');
  if (!p.compId) throw new Error('Component is required');
  if (!p.tagPath) throw new Error('OPC tag is required');
  if (!p.tagName) throw new Error('Tag name is required');
  if (!DATA_TYPES.includes(p.dataType)) throw new Error(`Data type must be one of ${DATA_TYPES.join(', ')}`);
  if (!TAG_TYPES.includes(p.tagType)) throw new Error(`Tag type must be one of ${TAG_TYPES.join(', ')}`);
  return p;
};

const assertCompAndServer = async (client, { compId, serverId, orgId }) => {
  const comp = await client.query(
    `SELECT comp_id FROM "tblAssetComponents"
      WHERE comp_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1`,
    [compId, orgId],
  );
  if (!comp.rows.length) throw new Error('Component not found');

  const server = await client.query(
    `SELECT server_id FROM "tblOpcServers"
      WHERE server_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1`,
    [serverId, orgId],
  );
  if (!server.rows.length) throw new Error('Server not found');
};

// Tag definitions are shared per org by name, so editing one updates every mapping that uses it.
const upsertOpcTag = async (client, { tagName, dataType, unit, tagType, orgId, userId }) => {
  const existingTag = await client.query(
    `SELECT tag_id FROM "tblOpcTags"
      WHERE org_id = $1 AND LOWER(tag_name) = LOWER($2) AND COALESCE(int_status, 1) = 1
      LIMIT 1`,
    [orgId, tagName],
  );
  if (existingTag.rows.length) {
    const tagId = existingTag.rows[0].tag_id;
    await client.query(
      `UPDATE "tblOpcTags"
          SET data_type = $2, unit = $3, tag_type = $4, changed_by = $5, changed_on = NOW()
        WHERE tag_id = $1`,
      [tagId, dataType, unit, tagType, userId],
    );
    return tagId;
  }
  const tagId = await generateCustomIdForClient(client, 'opc_tag', 3);
  await client.query(
    `INSERT INTO "tblOpcTags"
       (tag_id, tag_name, data_type, unit, tag_type, org_id, int_status, created_by, created_on, changed_by, changed_on)
     VALUES ($1, $2, $3, $4, $5, $6, 1, $7, NOW(), $7, NOW())`,
    [tagId, tagName, dataType, unit, tagType, orgId, userId],
  );
  return tagId;
};

exports.createCompTag = async (payload) => {
  const p = readCompTagPayload(payload);
  const { serverId, compId, tagPath, orgId, userId } = p;

  const client = await getDb().connect();
  try {
    await client.query('BEGIN');
    await assertCompAndServer(client, p);

    const existingMap = await client.query(
      `SELECT ct_id, int_status FROM "tblCompTags" WHERE server_id = $1 AND tag_full_path = $2`,
      [serverId, tagPath],
    );
    if (existingMap.rows.length && Number(existingMap.rows[0].int_status ?? 1) === 1) {
      throw new Error(`${tagPath} is already mapped on this server`);
    }

    const tagId = await upsertOpcTag(client, p);

    let ctId;
    if (existingMap.rows.length) {
      // Soft-deleted mapping for the same server path: reactivate it (unique server_id + path)
      ctId = existingMap.rows[0].ct_id;
      await client.query(
        `UPDATE "tblCompTags"
            SET comp_id = $2, tag_id = $3, org_id = $4, int_status = 1, changed_by = $5, changed_on = NOW()
          WHERE ct_id = $1`,
        [ctId, compId, tagId, orgId, userId],
      );
    } else {
      ctId = await generateCustomIdForClient(client, 'comp_tag', 3);
      await client.query(
        `INSERT INTO "tblCompTags"
           (ct_id, server_id, comp_id, tag_id, tag_full_path, org_id, int_status, created_by, created_on, changed_by, changed_on)
         VALUES ($1, $2, $3, $4, $5, $6, 1, $7, NOW(), $7, NOW())`,
        [ctId, serverId, compId, tagId, tagPath, orgId, userId],
      );
    }

    await client.query('COMMIT');
    return { ct_id: ctId, tag_id: tagId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

exports.updateCompTag = async (ctId, payload) => {
  const p = readCompTagPayload(payload);
  const { serverId, compId, tagPath, orgId, userId } = p;

  const client = await getDb().connect();
  try {
    await client.query('BEGIN');

    const current = await client.query(
      `SELECT ct.ct_id, ct.server_id, ct.tag_full_path, t.data_type
         FROM "tblCompTags" ct
         JOIN "tblOpcTags" t ON t.tag_id = ct.tag_id
        WHERE ct.ct_id = $1 AND ct.org_id = $2 AND COALESCE(ct.int_status, 1) = 1`,
      [ctId, orgId],
    );
    if (!current.rows.length) throw new Error('Mapping not found');
    const before = current.rows[0];

    await assertCompAndServer(client, p);

    const clash = await client.query(
      `SELECT ct_id, int_status FROM "tblCompTags"
        WHERE server_id = $1 AND tag_full_path = $2 AND ct_id <> $3`,
      [serverId, tagPath, ctId],
    );
    if (clash.rows.length) {
      throw new Error(
        Number(clash.rows[0].int_status ?? 1) === 1
          ? `${tagPath} is already mapped on this server`
          : `${tagPath} has a deleted mapping (${clash.rows[0].ct_id}); add it as a new mapping instead`,
      );
    }

    const rules = await client.query(
      `SELECT cbm_id FROM "tblCbm" WHERE ct_id = $1 AND COALESCE(int_status, 1) = 1 ORDER BY cbm_id`,
      [ctId],
    );
    if (rules.rows.length && operatorFamily(before.data_type) !== operatorFamily(p.dataType)) {
      throw new Error(
        `Condition rule(s) ${rules.rows.map((r) => r.cbm_id).join(', ')} use this tag as ${before.data_type}; ` +
          'delete them before changing to a different kind of data type',
      );
    }

    const tagId = await upsertOpcTag(client, p);
    await client.query(
      `UPDATE "tblCompTags"
          SET server_id = $2, comp_id = $3, tag_id = $4, tag_full_path = $5, changed_by = $6, changed_on = NOW()
        WHERE ct_id = $1`,
      [ctId, serverId, compId, tagId, tagPath, userId],
    );

    // Rules follow the mapping: new asset, and a fresh start if the tag being read changed.
    const signalChanged = before.server_id !== serverId || before.tag_full_path !== tagPath;
    await client.query(
      `UPDATE "tblCbm" r
          SET asset_id = c.asset_id,
              is_met = CASE WHEN $3 THEN false ELSE r.is_met END,
              last_evaluated_on = CASE WHEN $3 THEN NULL ELSE r.last_evaluated_on END,
              changed_by = $2, changed_on = NOW()
         FROM "tblAssetComponents" c
        WHERE r.ct_id = $1 AND c.comp_id = $4 AND COALESCE(r.int_status, 1) = 1`,
      [ctId, userId, signalChanged, compId],
    );
    const ruleRows = await client.query(
      `SELECT cbm_id, operator, value1, value2 FROM "tblCbm" WHERE ct_id = $1 AND COALESCE(int_status, 1) = 1`,
      [ctId],
    );
    for (const r of ruleRows.rows) {
      await client.query(`UPDATE "tblCbm" SET condition = $2 WHERE cbm_id = $1`, [
        r.cbm_id,
        describeCondition({ ...r, tag_name: p.tagName, unit: p.unit }),
      ]);
    }

    await client.query('COMMIT');
    return { ct_id: ctId, tag_id: tagId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

exports.deleteCompTag = async (ctId, { org_id, user_id }) => {
  const cbm = await getDb().query(
    `SELECT 1 FROM "tblCbm" WHERE ct_id = $1 AND COALESCE(int_status, 1) = 1 LIMIT 1`,
    [ctId],
  );
  if (cbm.rows.length) throw new Error('This mapping is used by a condition monitoring rule');

  const { rows } = await getDb().query(
    `UPDATE "tblCompTags"
        SET int_status = 0, changed_by = $3, changed_on = NOW()
      WHERE ct_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1
      RETURNING ct_id`,
    [ctId, org_id, user_id],
  );
  if (!rows.length) throw new Error('Mapping not found');
  return rows[0];
};

// ---------- Condition monitoring (CBM) rules ----------

const NUMERIC_TYPES = ['SHORT', 'LONG', 'REAL4', 'REAL8'];

const OPERATORS = {
  NUMERIC: [
    { value: '>', label: 'Greater than', values: 1 },
    { value: '>=', label: 'Greater than or equal', values: 1 },
    { value: '<', label: 'Less than', values: 1 },
    { value: '<=', label: 'Less than or equal', values: 1 },
    { value: '=', label: 'Equal to', values: 1 },
    { value: '!=', label: 'Not equal to', values: 1 },
    { value: 'BETWEEN', label: 'Between', values: 2 },
    { value: 'OUTSIDE', label: 'Outside range', values: 2 },
  ],
  BOOLEAN: [
    { value: 'IS_TRUE', label: 'Is true', values: 0 },
    { value: 'IS_FALSE', label: 'Is false', values: 0 },
  ],
  STRING: [
    { value: 'EQUALS', label: 'Equals', values: 1 },
    { value: 'NOT_EQUALS', label: 'Not equals', values: 1 },
    { value: 'CONTAINS', label: 'Contains', values: 1 },
  ],
};

const ACTION_TYPES = [
  { value: 'MAINT', label: 'CBM Maintenance' },
  { value: 'INSP', label: 'Inspection' },
];

const operatorFamily = (dataType) => {
  const dt = String(dataType || '').toUpperCase();
  if (NUMERIC_TYPES.includes(dt)) return 'NUMERIC';
  if (dt === 'BOOLEAN') return 'BOOLEAN';
  return 'STRING';
};

const OPERATOR_SYMBOLS = {
  IS_TRUE: 'is true',
  IS_FALSE: 'is false',
  EQUALS: '=',
  NOT_EQUALS: '≠',
  CONTAINS: 'contains',
};

const describeCondition = ({ tag_name, operator, value1, value2, unit }) => {
  const u = unit ? ` ${unit}` : '';
  if (operator === 'BETWEEN') return `${tag_name} between ${value1} and ${value2}${u}`;
  if (operator === 'OUTSIDE') return `${tag_name} outside ${value1} – ${value2}${u}`;
  if (operator === 'IS_TRUE' || operator === 'IS_FALSE') return `${tag_name} ${OPERATOR_SYMBOLS[operator]}`;
  return `${tag_name} ${OPERATOR_SYMBOLS[operator] || operator} ${value1}${u}`;
};

const validateRule = ({ data_type, operator, value1, value2, action_type }) => {
  const family = operatorFamily(data_type);
  const op = OPERATORS[family].find((o) => o.value === operator);
  if (!op) throw new Error(`Operator is not valid for data type ${data_type}`);
  if (!ACTION_TYPES.some((a) => a.value === action_type)) throw new Error('Action must be CBM Maintenance or Inspection');

  const v1 = value1 == null ? '' : String(value1).trim();
  const v2 = value2 == null ? '' : String(value2).trim();
  if (op.values >= 1 && v1 === '') throw new Error('Value is required');
  if (op.values === 2 && v2 === '') throw new Error('Second value is required');
  if (family === 'NUMERIC') {
    if (op.values >= 1 && !Number.isFinite(Number(v1))) throw new Error('Value must be a number');
    if (op.values === 2) {
      if (!Number.isFinite(Number(v2))) throw new Error('Second value must be a number');
      if (Number(v1) > Number(v2)) throw new Error('First value must be less than or equal to the second');
    }
  }
  return {
    value1: op.values >= 1 ? v1 : null,
    value2: op.values === 2 ? v2 : null,
  };
};

// Minutes between checks; the collector reads tags once a minute, so 1 is the floor.
const MAX_CHECK_MINUTES = 60 * 24 * 365;
const parseCheckFrequency = (raw) => {
  if (raw == null || String(raw).trim() === '') return 1;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error('Check frequency must be a whole number of minutes (at least 1)');
  if (n > MAX_CHECK_MINUTES) throw new Error('Check frequency cannot be more than 365 days');
  return n;
};

// Legacy rows hold 'COLLECTOR' (every reading), which counts as 1 minute.
const CHECK_MINUTES_SQL = `CASE WHEN r.check_frequency ~ '^[0-9]+$' THEN r.check_frequency::int ELSE 1 END`;

const getActiveCompTag = async (ctId, orgId) => {
  const { rows } = await getDb().query(
    `SELECT ct.ct_id, c.asset_id, t.tag_name, t.data_type, t.unit
       FROM "tblCompTags" ct
       JOIN "tblAssetComponents" c ON c.comp_id = ct.comp_id
       JOIN "tblOpcTags" t ON t.tag_id = ct.tag_id
      WHERE ct.ct_id = $1 AND ct.org_id = $2 AND COALESCE(ct.int_status, 1) = 1`,
    [ctId, orgId],
  );
  if (!rows.length) throw new Error('Mapped tag not found');
  return rows[0];
};

exports.listCbmRules = async (orgId) => {
  const { rows } = await getDb().query(
    `SELECT r.cbm_id, r.ct_id, r.asset_id, a.text AS asset_name, c.comp_id, c.comp_name,
            ct.server_id, ct.tag_full_path, t.tag_name, t.data_type, t.unit,
            r.operator, r.value1, r.value2, r.condition, r.action_type,
            ${CHECK_MINUTES_SQL} AS check_frequency_minutes,
            r.last_value, r.last_evaluated_on, r.is_met, r.last_triggered_on, r.last_trigger_ref,
            r.created_on
       FROM "tblCbm" r
       JOIN "tblCompTags" ct ON ct.ct_id = r.ct_id
       JOIN "tblAssetComponents" c ON c.comp_id = ct.comp_id
       JOIN "tblAssets" a ON a.asset_id = r.asset_id
       JOIN "tblOpcTags" t ON t.tag_id = ct.tag_id
      WHERE r.org_id = $1 AND COALESCE(r.int_status, 1) = 1
      ORDER BY a.text, c.comp_name, t.tag_name`,
    [orgId],
  );
  return rows;
};

exports.createCbmRule = async (payload) => {
  const ctId = clean(payload.ct_id);
  const operator = clean(payload.operator);
  const actionType = clean(payload.action_type);
  const { org_id: orgId, user_id: userId } = payload;
  if (!ctId) throw new Error('Mapped tag is required');

  const tag = await getActiveCompTag(ctId, orgId);
  const { value1, value2 } = validateRule({ ...tag, operator, value1: payload.value1, value2: payload.value2, action_type: actionType });
  const condition = describeCondition({ ...tag, operator, value1, value2 });
  const checkMinutes = parseCheckFrequency(payload.check_frequency_minutes);

  const cbmId = await generateCustomId('cbm', 3);
  const { rows } = await getDb().query(
    `INSERT INTO "tblCbm"
       (cbm_id, asset_id, ct_id, condition, check_frequency, operator, value1, value2, action_type,
        is_met, org_id, int_status, created_by, created_on, changed_by, changed_on)
     VALUES ($1, $2, $3, $4, $11, $5, $6, $7, $8, false, $9, 1, $10, NOW(), $10, NOW())
     RETURNING *`,
    [cbmId, tag.asset_id, ctId, condition, operator, value1, value2, actionType, orgId, userId, String(checkMinutes)],
  );
  return rows[0];
};

exports.updateCbmRule = async (cbmId, payload) => {
  const ctId = clean(payload.ct_id);
  const operator = clean(payload.operator);
  const actionType = clean(payload.action_type);
  const { org_id: orgId, user_id: userId } = payload;
  if (!ctId) throw new Error('Mapped tag is required');

  const tag = await getActiveCompTag(ctId, orgId);
  const { value1, value2 } = validateRule({ ...tag, operator, value1: payload.value1, value2: payload.value2, action_type: actionType });
  const condition = describeCondition({ ...tag, operator, value1, value2 });
  const checkMinutes = parseCheckFrequency(payload.check_frequency_minutes);

  // A changed condition starts fresh so it can trigger again on the next reading.
  const { rows } = await getDb().query(
    `UPDATE "tblCbm"
        SET asset_id = $2, ct_id = $3, condition = $4, operator = $5, value1 = $6, value2 = $7,
            action_type = $8, check_frequency = $11, is_met = false, last_evaluated_on = NULL,
            changed_by = $10, changed_on = NOW()
      WHERE cbm_id = $1 AND org_id = $9 AND COALESCE(int_status, 1) = 1
      RETURNING *`,
    [cbmId, tag.asset_id, ctId, condition, operator, value1, value2, actionType, orgId, userId, String(checkMinutes)],
  );
  if (!rows.length) throw new Error('Rule not found');
  return rows[0];
};

exports.deleteCbmRule = async (cbmId, { org_id, user_id }) => {
  const { rows } = await getDb().query(
    `UPDATE "tblCbm"
        SET int_status = 0, changed_by = $3, changed_on = NOW()
      WHERE cbm_id = $1 AND org_id = $2 AND COALESCE(int_status, 1) = 1
      RETURNING cbm_id`,
    [cbmId, org_id, user_id],
  );
  if (!rows.length) throw new Error('Rule not found');
  return rows[0];
};

exports.listCbmTagPaths = async (serverId, orgId) => {
  const { rows } = await getDb().query(
    `SELECT DISTINCT ct.tag_full_path
       FROM "tblCbm" r
       JOIN "tblCompTags" ct ON ct.ct_id = r.ct_id
      WHERE ct.server_id = $1 AND r.org_id = $2
        AND COALESCE(r.int_status, 1) = 1 AND COALESCE(ct.int_status, 1) = 1
      ORDER BY ct.tag_full_path`,
    [serverId, orgId],
  );
  return rows.map((r) => r.tag_full_path);
};

exports.listActiveRulesForPaths = async (serverId, orgId, paths) => {
  if (!paths.length) return [];
  const { rows } = await getDb().query(
    `SELECT r.cbm_id, r.asset_id, r.operator, r.value1, r.value2, r.action_type, r.is_met,
            r.last_trigger_ref,
            ct.tag_full_path, t.tag_name, t.data_type, t.unit
       FROM "tblCbm" r
       JOIN "tblCompTags" ct ON ct.ct_id = r.ct_id
       JOIN "tblOpcTags" t ON t.tag_id = ct.tag_id
      WHERE ct.server_id = $1 AND r.org_id = $2 AND ct.tag_full_path = ANY($3::varchar[])
        AND COALESCE(r.int_status, 1) = 1 AND COALESCE(ct.int_status, 1) = 1
        AND (r.last_evaluated_on IS NULL
             OR r.last_evaluated_on <= NOW() - make_interval(mins => ${CHECK_MINUTES_SQL}) + INTERVAL '10 seconds')`,
    [serverId, orgId, paths],
  );
  return rows;
};

const CBM_LOG_RETENTION_DAYS = 3;
const { STATEMENTS: CBM_LOG_DDL } = require('./cbmReadingLogSchema');

const insertReadingLog = (db, cbmId, { value, conditionMet, outcome, triggerRef }) =>
  db.query(
    `INSERT INTO "tblCbmReadingLog"
       (cbm_id, asset_id, ct_id, server_id, tag_full_path, value, is_met, outcome, trigger_ref, recorded_on, org_id)
     SELECT r.cbm_id, r.asset_id, r.ct_id, ct.server_id, ct.tag_full_path, $2, $3, $4, $5, r.last_evaluated_on, r.org_id
       FROM "tblCbm" r
       LEFT JOIN "tblCompTags" ct ON ct.ct_id = r.ct_id
      WHERE r.cbm_id = $1`,
    [cbmId, value, conditionMet, outcome || null, triggerRef || null],
  );

// History must never stop rule evaluation, so a missing table is created on first use.
const logRuleReading = async (cbmId, entry) => {
  const db = getDb();
  try {
    await insertReadingLog(db, cbmId, entry);
  } catch (err) {
    if (err.code !== '42P01') {
      console.error(`[CBM] Could not log reading for ${cbmId}:`, err.message);
      return;
    }
    try {
      for (const sql of CBM_LOG_DDL) await db.query(sql);
      await insertReadingLog(db, cbmId, entry);
    } catch (retryErr) {
      console.error(`[CBM] Could not log reading for ${cbmId}:`, retryErr.message);
    }
  }
};

/**
 * isMet is the latched state stored on the rule; conditionMet (defaults to isMet) is what the
 * reading itself showed and is what goes into the 3-day reading log.
 * When isMet becomes false (condition normal / work completed), clear last_trigger_ref so the
 * next exceed can open a fresh WO and the dashboard stops showing a stale alert.
 */
exports.saveRuleEvaluation = async (cbmId, { value, isMet, triggerRef, conditionMet = isMet, outcome, clearTriggerRef = false }) => {
  const stored = value == null ? null : String(value).slice(0, 100);
  const clearRef = clearTriggerRef || isMet === false;
  await getDb().query(
    `UPDATE "tblCbm"
        SET last_value = $2, last_evaluated_on = NOW(), is_met = $3,
            last_triggered_on = CASE WHEN $4::varchar IS NULL THEN last_triggered_on ELSE NOW() END,
            last_trigger_ref = CASE
              WHEN $5::boolean THEN NULL
              ELSE COALESCE($4::varchar, last_trigger_ref)
            END
      WHERE cbm_id = $1`,
    [cbmId, stored, isMet, triggerRef || null, clearRef],
  );
  await logRuleReading(cbmId, { value: stored, conditionMet, outcome, triggerRef });
};

/**
 * Clear latched CBM alerts linked to a completed/cancelled maintenance or inspection.
 * Matches tblCbm.last_trigger_ref to ams_id / wfamsh_id / ais_id.
 */
exports.clearLatchByTriggerRef = async ({ ref, orgId }) => {
  const id = String(ref || '').trim();
  if (!id) return [];
  const params = [id];
  let orgSql = '';
  if (orgId) {
    params.push(orgId);
    orgSql = ` AND org_id = $${params.length}`;
  }
  const { rows } = await getDb().query(
    `UPDATE "tblCbm"
        SET is_met = false,
            last_trigger_ref = NULL,
            last_evaluated_on = NOW(),
            changed_on = NOW(),
            changed_by = 'CBM'
      WHERE last_trigger_ref = $1
        AND COALESCE(is_met, false) = true
        AND COALESCE(int_status, 1) = 1
        ${orgSql}
      RETURNING cbm_id, asset_id, org_id`,
    params,
  );
  return rows;
};

exports.pruneReadingLog = async (orgId) => {
  try {
    const { rowCount } = await getDb().query(
      `DELETE FROM "tblCbmReadingLog"
        WHERE org_id = $1 AND recorded_on < NOW() - make_interval(days => $2)`,
      [orgId, CBM_LOG_RETENTION_DAYS],
    );
    return rowCount;
  } catch (err) {
    if (err.code !== '42P01') console.error('[CBM] Could not prune reading log:', err.message);
    return 0;
  }
};

exports.DATA_TYPES = DATA_TYPES;
exports.TAG_TYPES = TAG_TYPES;
exports.OPERATORS = OPERATORS;
exports.ACTION_TYPES = ACTION_TYPES;
exports.operatorFamily = operatorFamily;
exports.MAX_CHECK_MINUTES = MAX_CHECK_MINUTES;
exports.CBM_LOG_RETENTION_DAYS = CBM_LOG_RETENTION_DAYS;
