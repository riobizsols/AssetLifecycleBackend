#!/usr/bin/env node
/**
 * Seed Production apps + nav (ORG003 NGP + ORG004 Manufacturing) and demo shifts/lines.
 *
 *   node scripts/seed-production-nav-and-demo.js
 *   node scripts/seed-production-nav-and-demo.js --db=ngp_db
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Client } = require('pg');
const { buildSchemaDbUrl } = require('../utils/tenantSchemaReference');
const { buildPoolConfig } = require('../utils/pgSsl');
const { ensureProductionSchema } = require('../utils/ensureProductionSchema');

const APPS = [
  { id: 'PRODUCTIONDASHBOARD', label: 'Production Dashboard' },
  { id: 'PRODUCTIONLINES', label: 'Production Lines' },
  { id: 'MACHAVAIL', label: 'Machine Availability' },
  { id: 'PRODUCTIONDATA', label: 'Production Data Entry' },
  { id: 'PRODUCTIONAVAILREPORT', label: 'Production Availability' },
];

const TARGETS = [
  { db: 'ngp_db', org: 'ORG003' },
  { db: 'manufacturing_db', org: 'ORG004' },
];

async function nextNavId(client) {
  const { rows } = await client.query(`
    SELECT COALESCE(MAX(
      CASE WHEN job_role_nav_id ~ '^JRN[0-9]+$'
        THEN CAST(SUBSTRING(job_role_nav_id FROM 4) AS INTEGER) ELSE 0 END
    ), 0) + 1 AS n FROM "tblJobRoleNav"`);
  return `JRN${String(rows[0].n).padStart(3, '0')}`;
}

async function ensureApp(client, app, orgId) {
  await client.query(
    `INSERT INTO "tblApps" (app_id, text, int_status, org_id)
     VALUES ($1, $2, true, $3)
     ON CONFLICT (app_id) DO UPDATE SET text = EXCLUDED.text, int_status = true`,
    [app.id, app.label, orgId],
  );
}

async function ensureGroup(client, jobRoleId, orgId, label) {
  const existing = await client.query(
    `SELECT job_role_nav_id FROM "tblJobRoleNav"
      WHERE job_role_id = $1 AND org_id = $2 AND mob_desk = 'D' AND is_group = true
        AND LOWER(TRIM(label)) = LOWER($3) AND COALESCE(int_status,1)=1 LIMIT 1`,
    [jobRoleId, orgId, label],
  );
  if (existing.rows[0]) return existing.rows[0].job_role_nav_id;
  const navId = await nextNavId(client);
  const seq = await client.query(
    `SELECT COALESCE(MAX(sequence),0)+1 AS n FROM "tblJobRoleNav"
      WHERE job_role_id = $1 AND parent_id IS NULL AND org_id = $2 AND mob_desk = 'D'`,
    [jobRoleId, orgId],
  );
  await client.query(
    `INSERT INTO "tblJobRoleNav"
       (job_role_nav_id, job_role_id, parent_id, app_id, label, is_group, sequence, access_level, mob_desk, int_status, org_id)
     VALUES ($1,$2,NULL,NULL,$3,true,$4,'A','D',1,$5)`,
    [navId, jobRoleId, label, seq.rows[0].n, orgId],
  );
  return navId;
}

async function ensureChild(client, jobRoleId, orgId, parentId, appId, label) {
  const exists = await client.query(
    `SELECT 1 FROM "tblJobRoleNav"
      WHERE job_role_id = $1 AND org_id = $2 AND mob_desk = 'D' AND app_id = $3 LIMIT 1`,
    [jobRoleId, orgId, appId],
  );
  if (exists.rows.length) return;
  const navId = await nextNavId(client);
  const seq = await client.query(
    `SELECT COALESCE(MAX(sequence),0)+1 AS n FROM "tblJobRoleNav"
      WHERE job_role_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND org_id = $3 AND mob_desk = 'D'`,
    [jobRoleId, parentId, orgId],
  );
  await client.query(
    `INSERT INTO "tblJobRoleNav"
       (job_role_nav_id, job_role_id, parent_id, app_id, label, is_group, sequence, access_level, mob_desk, int_status, org_id)
     VALUES ($1,$2,$3,$4,$5,false,$6,'A','D',1,$7)`,
    [navId, jobRoleId, parentId, appId, label, seq.rows[0].n, orgId],
  );
  console.log(`  + ${jobRoleId} ${appId}`);
}

async function seedDemo(client, orgId) {
  await ensureProductionSchema(client);

  const shifts = [
    { id: 'SHF001', name: 'Shift A', start: '06:00', end: '14:00' },
    { id: 'SHF002', name: 'Shift B', start: '14:00', end: '22:00' },
    { id: 'SHF003', name: 'Shift C', start: '22:00', end: '06:00' },
  ];
  for (const s of shifts) {
    await client.query(
      `INSERT INTO "tblShifts"
         (shift_id, shift_name, shift_start_time, shift_end_time, org_id, int_status, created_by, created_on, changed_by, changed_on)
       VALUES ($1,$2,$3::time,$4::time,$5,1,'SEED',NOW(),'SEED',NOW())
       ON CONFLICT (shift_id) DO UPDATE SET
         shift_name = EXCLUDED.shift_name,
         shift_start_time = EXCLUDED.shift_start_time,
         shift_end_time = EXCLUDED.shift_end_time,
         org_id = EXCLUDED.org_id,
         int_status = 1`,
      [s.id, s.name, s.start, s.end, orgId],
    );
  }

  const { rows: assets } = await client.query(
    `SELECT asset_id, text FROM "tblAssets"
      WHERE ($1::text IS NULL OR org_id = $1)
      ORDER BY text ASC NULLS LAST LIMIT 10`,
    [orgId],
  );

  await client.query(
    `INSERT INTO "tblProductionLine"
       (line_id, line_name, description, org_id, int_status, created_by, created_on, changed_by, changed_on)
     VALUES
       ('PLINE001', 'Processing Line – CNC & Furnace', 'Line 1 demo', $1, 1, 'SEED', NOW(), 'SEED', NOW()),
       ('PLINE002', 'Heat Treatment Line', 'Line 2 demo', $1, 1, 'SEED', NOW(), 'SEED', NOW())
     ON CONFLICT (line_id) DO UPDATE SET line_name = EXCLUDED.line_name, org_id = EXCLUDED.org_id, int_status = 1`,
    [orgId],
  );

  await client.query(`DELETE FROM "tblProductionLineAsset" WHERE line_id IN ('PLINE001','PLINE002') AND org_id = $1`, [orgId]);

  const line1 = assets.slice(0, Math.min(5, assets.length));
  const line2 = assets.slice(Math.min(5, assets.length), Math.min(10, assets.length));
  let i = 1;
  for (const a of line1) {
    await client.query(
      `INSERT INTO "tblProductionLineAsset"
         (pla_id, line_id, asset_id, sequence, org_id, created_by, created_on, changed_by, changed_on)
       VALUES ($1,'PLINE001',$2,$3,$4,'SEED',NOW(),'SEED',NOW())
       ON CONFLICT (pla_id) DO NOTHING`,
      [`PLA${String(i).padStart(3, '0')}`, a.asset_id, i, orgId],
    );
    i += 1;
  }
  let j = 1;
  for (const a of line2) {
    await client.query(
      `INSERT INTO "tblProductionLineAsset"
         (pla_id, line_id, asset_id, sequence, org_id, created_by, created_on, changed_by, changed_on)
       VALUES ($1,'PLINE002',$2,$3,$4,'SEED',NOW(),'SEED',NOW())
       ON CONFLICT (pla_id) DO NOTHING`,
      [`PLA${String(100 + j).padStart(3, '0')}`, a.asset_id, j, orgId],
    );
    j += 1;
  }

  if (assets[0]) {
    const assetId = assets[0].asset_id;
    await client.query(`DELETE FROM "tblMachAvail" WHERE machaval_id LIKE 'MAVDEMO%' AND org_id = $1`, [orgId]);
    await client.query(
      `INSERT INTO "tblMachAvail"
         (machaval_id, asset_id, break_start, break_end, reason, org_id, created_by, created_on, changed_by, changed_on)
       VALUES
         ('MAVDEMO001', $1, NOW() - INTERVAL '5 hours', NOW() - INTERVAL '4 hours 30 minutes', 'Changeover', $2, 'SEED', NOW(), 'SEED', NOW()),
         ('MAVDEMO002', $1, NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 hour', 'Maintenance', $2, 'SEED', NOW(), 'SEED', NOW())
       ON CONFLICT (machaval_id) DO NOTHING`,
      [assetId, orgId],
    );
    const today = new Date().toISOString().slice(0, 10);
    await client.query(
      `INSERT INTO "tblProductionData"
         (pd_id, asset_id, prod_date, shift_id, ideal_cycle_time, target_prod, actual_prod, defective_prod,
          org_id, created_by, created_on, changed_by, changed_on)
       VALUES ('PDDEMO001', $1, $2::date, 'SHF001', 0.7, 100, 92, 2, $3, 'SEED', NOW(), 'SEED', NOW())
       ON CONFLICT (pd_id) DO UPDATE SET actual_prod = EXCLUDED.actual_prod, target_prod = EXCLUDED.target_prod`,
      [assetId, today, orgId],
    );
  }

  console.log(`  ✓ demo shifts/lines/sample data for ${orgId} (assets used: ${assets.length})`);
}

(async () => {
  const argDb = process.argv.find((a) => a.startsWith('--db='))?.slice(5);
  const base = process.env.TENANT_DATABASE_URL || process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL required');

  const list = argDb
    ? TARGETS.filter((t) => t.db === argDb)
    : TARGETS;

  for (const t of list) {
    const url = buildSchemaDbUrl(base, t.db);
    const client = new Client(buildPoolConfig(url, { connectionTimeoutMillis: 30000 }));
    await client.connect();
    console.log(`\n[${t.db}]`);
    try {
      for (const app of APPS) await ensureApp(client, app, t.org);

      const roles = await client.query(
        `SELECT DISTINCT job_role_id FROM "tblJobRoleNav"
          WHERE org_id = $1 AND mob_desk = 'D' AND COALESCE(int_status,1)=1`,
        [t.org],
      );
      for (const role of roles.rows) {
        try {
          const prodGroup = await ensureGroup(client, role.job_role_id, t.org, 'Production');
          await ensureChild(client, role.job_role_id, t.org, prodGroup, 'PRODUCTIONDASHBOARD', 'Production Dashboard');
          await ensureChild(client, role.job_role_id, t.org, prodGroup, 'PRODUCTIONLINES', 'Production Lines');
          await ensureChild(client, role.job_role_id, t.org, prodGroup, 'MACHAVAIL', 'Machine Availability');
          await ensureChild(client, role.job_role_id, t.org, prodGroup, 'PRODUCTIONDATA', 'Production Data Entry');

          const reports = await client.query(
            `SELECT job_role_nav_id FROM "tblJobRoleNav"
              WHERE job_role_id = $1 AND org_id = $2 AND mob_desk = 'D' AND is_group = true
                AND LOWER(TRIM(label)) = 'reports' AND COALESCE(int_status,1)=1 LIMIT 1`,
            [role.job_role_id, t.org],
          );
          if (reports.rows[0]) {
            await ensureChild(
              client,
              role.job_role_id,
              t.org,
              reports.rows[0].job_role_nav_id,
              'PRODUCTIONAVAILREPORT',
              'Production Availability',
            );
          }
        } catch (roleErr) {
          console.error(`  nav skip ${role.job_role_id}: ${roleErr.message}`);
        }
      }

      await seedDemo(client, t.org);
      console.log('  Done');
    } catch (e) {
      console.error(`  FAILED: ${e.message}`);
    } finally {
      await client.end();
    }
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
