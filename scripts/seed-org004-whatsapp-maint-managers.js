/**
 * Create ORG004 Maintenance Manager test logins for WhatsApp approval testing.
 *
 *   Praveen  → 8056696116
 *   Karthick → 9342611078
 *
 * Usage:
 *   node scripts/seed-org004-whatsapp-maint-managers.js
 *
 * Optional:
 *   TEST_USERS_PASSWORD=YourPass node scripts/seed-org004-whatsapp-maint-managers.js
 */
require('dotenv').config();
const bcrypt = require('bcrypt');
const { getTenantPool } = require('../services/tenantService');
const { runWithDb, getDbFromContext } = require('../utils/dbContext');
const { ensureWhatsAppSchema } = require('../utils/ensureWhatsAppSchema');
const { normalizeWhatsAppPhone, maskWhatsAppPhone } = require('../utils/whatsappPhone');
const {
  registerTenantWhatsApp,
  unregisterTenantWhatsApp,
} = require('../services/tenantWhatsAppRegistryService');

const ORG_ID = 'ORG004';
const ROLE_ID = 'JR002';
const CREATED_BY = 'USR004';
const PASSWORD = process.env.TEST_USERS_PASSWORD || 'Test@12345';

const USERS = [
  {
    key: 'praveen',
    fullName: 'Praveen',
    email: 'praveen.maint@agsmanufacturing.in',
    phoneLocal: '8056696116',
    branchId: 'BR001',
    deptId: 'DPT002',
  },
  {
    key: 'karthick',
    fullName: 'Karthick',
    email: 'karthick.maint@agsmanufacturing.in',
    phoneLocal: '9342611078',
    branchId: 'BR002',
    deptId: 'DPT004',
  },
];

async function nextPrefixedId(db, table, column, prefix, pad) {
  const { rows } = await db.query(
    `
    SELECT ${column} AS id
      FROM "${table}"
     WHERE ${column} ~ $1
     ORDER BY CAST(SUBSTRING(${column} FROM '[0-9]+$') AS INTEGER) DESC
     LIMIT 1
    `,
    [`^${prefix}[0-9]+$`],
  );
  const last = rows[0]?.id ? Number(String(rows[0].id).replace(/\D/g, '')) : 0;
  return `${prefix}${String(last + 1).padStart(pad, '0')}`;
}

async function clearPhoneFromOtherUsers(db, phoneLocal, waPhone, keepUserId) {
  const { rows } = await db.query(
    `
    SELECT user_id, full_name, phone, whatsapp_phone, emp_int_id
      FROM "tblUsers"
     WHERE org_id = $1
       AND user_id <> $2
       AND (
         regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') LIKE $3
         OR regexp_replace(COALESCE(whatsapp_phone, ''), '\\D', '', 'g') LIKE $4
       )
    `,
    [ORG_ID, keepUserId, `%${phoneLocal}`, `%${waPhone.slice(-10)}`],
  );

  for (const row of rows) {
    await db.query(
      `
      UPDATE "tblUsers"
         SET phone = NULL,
             whatsapp_phone = NULL,
             whatsapp_opted_in = false,
             whatsapp_opted_on = NULL,
             changed_by = $2,
             changed_on = CURRENT_DATE
       WHERE user_id = $1
      `,
      [row.user_id, CREATED_BY],
    );
    if (row.emp_int_id) {
      // phone_number is NOT NULL — park a non-WhatsApp placeholder so the test number can move.
      const placeholder = `9${String(row.user_id).replace(/\D/g, '').padStart(9, '0')}`.slice(0, 10);
      await db.query(
        `
        UPDATE "tblEmployees"
           SET phone_number = $2,
               changed_by = $3,
               changed_on = CURRENT_TIMESTAMP
         WHERE emp_int_id = $1
        `,
        [row.emp_int_id, placeholder, CREATED_BY],
      );
      await db.query(
        `
        UPDATE "tblUsers"
           SET phone = $2
         WHERE user_id = $1 AND phone IS NULL
        `,
        [row.user_id, placeholder],
      );
    }
    console.log(
      `  freed phone from ${row.user_id} (${row.full_name}) — was ${row.phone || row.whatsapp_phone}`,
    );
  }
}

async function ensureUserJobRole(db, userId) {
  const existing = await db.query(
    `SELECT user_job_role_id FROM "tblUserJobRoles" WHERE user_id = $1 AND job_role_id = $2 LIMIT 1`,
    [userId, ROLE_ID],
  );
  if (existing.rows[0]) return existing.rows[0].user_job_role_id;
  const ujrId = await nextPrefixedId(db, 'tblUserJobRoles', 'user_job_role_id', 'UJR', 3);
  await db.query(
    `INSERT INTO "tblUserJobRoles" (user_job_role_id, user_id, job_role_id) VALUES ($1, $2, $3)`,
    [ujrId, userId, ROLE_ID],
  );
  return ujrId;
}

async function ensureAcm(db, userId, branchId, deptId) {
  const acmId = `ACM_${userId}`;
  await db.query(`DELETE FROM "tblACM" WHERE user_id = $1`, [userId]);
  await db.query(
    `
    INSERT INTO "tblACM" (
      acm_id, user_id, access_level, org_id, branch_id, dept_id,
      int_status, created_by, created_on, changed_by, changed_on
    ) VALUES (
      $1, $2, 'Write', $3, $4, $5,
      1, $6, CURRENT_TIMESTAMP, $6, CURRENT_TIMESTAMP
    )
    `,
    [acmId, userId, ORG_ID, branchId, deptId, CREATED_BY],
  );
  return acmId;
}

async function ensureWhatsAppPrefs(db, userId) {
  const types = ['general', 'workflow_approval', 'maintenance_approval'];
  for (const type of types) {
    const existing = await db.query(
      `SELECT preference_id FROM "tblNotificationPreferences"
        WHERE user_id = $1 AND notification_type = $2
        LIMIT 1`,
      [userId, type],
    );
    if (existing.rows[0]) {
      await db.query(
        `
        UPDATE "tblNotificationPreferences"
           SET is_enabled = true,
               email_enabled = true,
               push_enabled = true,
               whatsapp_enabled = true
         WHERE preference_id = $1
        `,
        [existing.rows[0].preference_id],
      );
      continue;
    }
    // preference_id is varchar(20)
    const prefId = await nextPrefixedId(db, 'tblNotificationPreferences', 'preference_id', 'PREF', 4);
    await db.query(
      `
      INSERT INTO "tblNotificationPreferences" (
        preference_id, user_id, notification_type,
        is_enabled, email_enabled, push_enabled, whatsapp_enabled
      ) VALUES ($1, $2, $3, true, true, true, true)
      `,
      [prefId, userId, type],
    );
  }
}

async function upsertManager(db, def, passwordHash) {
  const waPhone = normalizeWhatsAppPhone(def.phoneLocal);
  if (!waPhone) throw new Error(`Invalid phone for ${def.fullName}: ${def.phoneLocal}`);

  let userId;
  const byEmail = await db.query(
    `SELECT user_id, emp_int_id FROM "tblUsers" WHERE lower(email) = lower($1) LIMIT 1`,
    [def.email],
  );
  if (byEmail.rows[0]) {
    userId = byEmail.rows[0].user_id;
  } else {
    userId = await nextPrefixedId(db, 'tblUsers', 'user_id', 'USR', 3);
  }

  await clearPhoneFromOtherUsers(db, def.phoneLocal, waPhone, userId);

  let empIntId = byEmail.rows[0]?.emp_int_id || null;
  let employeeId = null;
  if (empIntId) {
    const emp = await db.query(
      `SELECT employee_id FROM "tblEmployees" WHERE emp_int_id = $1 LIMIT 1`,
      [empIntId],
    );
    employeeId = emp.rows[0]?.employee_id || null;
  } else {
    empIntId = await nextPrefixedId(db, 'tblEmployees', 'emp_int_id', 'EMP_INT_', 4);
    employeeId = await nextPrefixedId(db, 'tblEmployees', 'employee_id', 'EMP', 3);
    await db.query(
      `
      INSERT INTO "tblEmployees" (
        emp_int_id, employee_id, name, first_name, last_name, middle_name,
        full_name, email_id, dept_id, phone_number, employee_type,
        joining_date, releiving_date, language_code, int_status,
        created_by, created_on, changed_by, changed_on, org_id, branch_id
      ) VALUES (
        $1, $2, $3, NULL, NULL, NULL,
        $3, $4, $5, $6, 'PERMANENT',
        CURRENT_TIMESTAMP, NULL, 'EN', 1,
        $7, CURRENT_TIMESTAMP, $7, CURRENT_TIMESTAMP, $8, $9
      )
      `,
      [
        empIntId,
        employeeId,
        def.fullName,
        def.email,
        def.deptId,
        def.phoneLocal,
        CREATED_BY,
        ORG_ID,
        def.branchId,
      ],
    );
  }

  if (employeeId) {
    await db.query(
      `
      UPDATE "tblEmployees"
         SET name = $2,
             full_name = $2,
             email_id = $3,
             dept_id = $4,
             phone_number = $5,
             branch_id = $6,
             org_id = $7,
             int_status = 1,
             changed_by = $8,
             changed_on = CURRENT_TIMESTAMP
       WHERE emp_int_id = $1
      `,
      [
        empIntId,
        def.fullName,
        def.email,
        def.deptId,
        def.phoneLocal,
        def.branchId,
        ORG_ID,
        CREATED_BY,
      ],
    );
  }

  if (byEmail.rows[0]) {
    await db.query(
      `
      UPDATE "tblUsers"
         SET full_name = $2,
             email = $3,
             phone = $4,
             job_role_id = $5,
             password = $6,
             org_id = $7,
             branch_id = $8,
             dept_id = $9,
             emp_int_id = $10,
             whatsapp_phone = $11,
             whatsapp_opted_in = true,
             whatsapp_opted_on = COALESCE(whatsapp_opted_on, CURRENT_TIMESTAMP),
             int_status = 1,
             changed_by = $12,
             changed_on = CURRENT_DATE
       WHERE user_id = $1
      `,
      [
        userId,
        def.fullName,
        def.email,
        def.phoneLocal,
        ROLE_ID,
        passwordHash,
        ORG_ID,
        def.branchId,
        def.deptId,
        empIntId,
        waPhone,
        CREATED_BY,
      ],
    );
  } else {
    await db.query(
      `
      INSERT INTO "tblUsers" (
        org_id, user_id, full_name, email, phone, job_role_id, password,
        created_by, created_on, changed_by, changed_on, time_zone,
        date_format, language_code, int_status, dept_id, emp_int_id, branch_id,
        whatsapp_phone, whatsapp_opted_in, whatsapp_opted_on
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, CURRENT_DATE, $8, CURRENT_DATE, 'IST',
        'YYYY-MM-DD', 'EN', 1, $9, $10, $11,
        $12, true, CURRENT_TIMESTAMP
      )
      `,
      [
        ORG_ID,
        userId,
        def.fullName,
        def.email,
        def.phoneLocal,
        ROLE_ID,
        passwordHash,
        CREATED_BY,
        def.deptId,
        empIntId,
        def.branchId,
        waPhone,
      ],
    );
  }

  const ujrId = await ensureUserJobRole(db, userId);
  const acmId = await ensureAcm(db, userId, def.branchId, def.deptId);
  await ensureWhatsAppPrefs(db, userId);

  try {
    await unregisterTenantWhatsApp({ phone: waPhone });
  } catch (_) {
    /* ignore */
  }
  const registry = await registerTenantWhatsApp({
    phone: waPhone,
    orgId: ORG_ID,
    userId,
  });

  return {
    userId,
    empIntId,
    employeeId,
    email: def.email,
    fullName: def.fullName,
    phoneLocal: def.phoneLocal,
    whatsappPhone: waPhone,
    maskedPhone: maskWhatsAppPhone(waPhone),
    ujrId,
    acmId,
    registry,
  };
}

(async () => {
  const roleCheckPool = await getTenantPool(ORG_ID);
  await runWithDb(roleCheckPool, async () => {
    const db = getDbFromContext();
    await ensureWhatsAppSchema(db);

    const role = await db.query(
      `SELECT job_role_id, text FROM "tblJobRoles"
        WHERE org_id = $1 AND job_role_id = $2 AND int_status = 1
        LIMIT 1`,
      [ORG_ID, ROLE_ID],
    );
    if (!role.rows[0]) {
      throw new Error(`Missing active ${ROLE_ID} Maintenance Manager role in ${ORG_ID}`);
    }

    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const created = [];

    for (const def of USERS) {
      console.log(`\nSeeding ${def.fullName}…`);
      created.push(await upsertManager(db, def, passwordHash));
    }

    console.log('\n════════════════════════════════════════');
    console.log('Maintenance Manager WhatsApp test logins');
    console.log('════════════════════════════════════════');
    created.forEach((u) => {
      console.log(
        [
          `${u.fullName}`,
          `  user_id:   ${u.userId}`,
          `  email:     ${u.email}`,
          `  password:  ${PASSWORD}`,
          `  role:      ${ROLE_ID} Maintenance Manager`,
          `  phone:     ${u.phoneLocal}`,
          `  whatsapp:  ${u.whatsappPhone} (${u.maskedPhone})`,
          `  employee:  ${u.empIntId} / ${u.employeeId}`,
          `  registry:  ${u.registry?.subdomain || 'n/a'}`,
        ].join('\n'),
      );
      console.log('');
    });
  });
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
