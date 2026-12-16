/**
 * Prove one-decision lock on WhatsApp Approve/Deny.
 *
 * Meta cannot reach localhost webhooks until a public webhook is configured.
 * Default run only sends the template + stores a pending token (no auto replies).
 * Simulate each tap separately so replies match real user timing:
 *   1st tap → confirm only
 *   2nd tap → already decided / other button not allowed
 *
 * Usage:
 *   node scripts/test-whatsapp-approval-lock.js 919677898085
 *   node scripts/test-whatsapp-approval-lock.js 919677898085 approve <token>
 *   node scripts/test-whatsapp-approval-lock.js 919677898085 deny <token>
 */
require('dotenv').config();
const crypto = require('crypto');
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const { ensureWhatsAppSchema } = require('../utils/ensureWhatsAppSchema');
const { normalizeWhatsAppPhone } = require('../utils/whatsappPhone');
const whatsappCloud = require('../services/whatsappCloudService');
const whatsappApprovalService = require('../services/whatsappApprovalService');

const phoneArg = normalizeWhatsAppPhone(process.argv[2] || '919677898085');
const orgId = process.env.WHATSAPP_TEST_ORG_ID || 'ORG004';
const templateName =
  process.env.WHATSAPP_TEMPLATE_APPROVAL || 'alm_maintenance_approval';
const lang = process.env.WHATSAPP_TEMPLATE_LANG || 'en';

async function findOrBindUser(pool, phone) {
  await ensureWhatsAppSchema(pool);
  let { rows } = await pool.query(
    `SELECT user_id, org_id, full_name, whatsapp_phone, whatsapp_opted_in, emp_int_id
       FROM "tblUsers"
      WHERE whatsapp_phone = $1 AND int_status = 1
      LIMIT 1`,
    [phone],
  );
  if (rows[0]) {
    if (!rows[0].whatsapp_opted_in) {
      await pool.query(
        `UPDATE "tblUsers"
            SET whatsapp_opted_in = true, whatsapp_opted_on = CURRENT_TIMESTAMP
          WHERE user_id = $1`,
        [rows[0].user_id],
      );
      rows[0].whatsapp_opted_in = true;
    }
    return rows[0];
  }

  // Bind test phone to an active user so inbound matching works
  const pick = await pool.query(
    `SELECT user_id, org_id, full_name, emp_int_id
       FROM "tblUsers"
      WHERE int_status = 1
      ORDER BY CASE WHEN org_id = $1 THEN 0 ELSE 1 END, created_on NULLS LAST
      LIMIT 1`,
    [orgId],
  );
  if (!pick.rows[0]) throw new Error('No active user found in tenant DB to bind WhatsApp phone');
  await pool.query(
    `UPDATE "tblUsers"
        SET whatsapp_phone = $1,
            whatsapp_opted_in = true,
            whatsapp_opted_on = CURRENT_TIMESTAMP
      WHERE user_id = $2`,
    [phone, pick.rows[0].user_id],
  );
  return {
    ...pick.rows[0],
    whatsapp_phone: phone,
    whatsapp_opted_in: true,
  };
}

async function insertDemoApproval(pool, { token, userId, org }) {
  const hours = Number(process.env.WHATSAPP_APPROVAL_TTL_HOURS || 72);
  await pool.query(
    `INSERT INTO "tblWhatsAppApprovals" (
        token, user_id, org_id, kind, notification_type,
        asset_id, asset_name, status, expires_on
     ) VALUES ($1,$2,$3,'demo','workflow_approval',$4,$5,'pending',
               CURRENT_TIMESTAMP + ($6::text || ' hours')::interval)`,
    [
      token,
      userId,
      org,
      'TEST-ASSET',
      'Scrap Bay Dust Collector',
      Number.isFinite(hours) && hours > 0 ? hours : 72,
    ],
  );
}

async function main() {
  if (!whatsappCloud.isConfigured()) {
    console.error('WhatsApp Cloud API is not configured in .env');
    process.exit(1);
  }
  if (!phoneArg || phoneArg.length < 10) {
    console.error(
      'Usage:\n  node scripts/test-whatsapp-approval-lock.js <phone>\n  node scripts/test-whatsapp-approval-lock.js <phone> approve <token>\n  node scripts/test-whatsapp-approval-lock.js <phone> deny <token>',
    );
    process.exit(1);
  }

  const actionArg = process.argv[3];
  const tokenArg = process.argv[4];
  if (actionArg) {
    await simulateTap(phoneArg, actionArg, tokenArg);
    return;
  }

  const pool = await getTenantPool(orgId);
  const demoToken = crypto.randomBytes(8).toString('hex');

  await runWithDb(pool, async () => {
    const user = await findOrBindUser(pool, phoneArg);
    console.log(`Bound phone ${phoneArg} → user ${user.user_id} (${user.full_name || 'n/a'})`);

    await insertDemoApproval(pool, {
      token: demoToken,
      userId: user.user_id,
      org: user.org_id || orgId,
    });
    console.log(`Stored pending demo approval token: ${demoToken}`);

    const send = await whatsappCloud.sendTemplateMessage({
      to: phoneArg,
      templateName,
      languageCode: lang,
      bodyParams: [
        user.full_name || 'ALM Test User',
        'Scrap Bay Dust Collector',
        'System Administrator',
        '16/12/2026',
      ],
      buttonPayloads: [`APPROVE:${demoToken}`, `DENY:${demoToken}`],
    });
    if (!send.success) {
      console.error('Template send FAILED', send.message || send.error || send);
      process.exit(1);
    }
    console.log('Template sent. wamid=', send.data?.messages?.[0]?.id);
    console.log(`Pending token stored: ${demoToken}`);
    console.log(
      '\nNo auto replies. Designed flow:',
    );
    console.log('  1st user tap → confirm Approve OR Deny only');
    console.log('  2nd user tap → already decided / other button not allowed');
    console.log('\nLab simulate (one tap at a time):');
    console.log(
      `  node scripts/test-whatsapp-approval-lock.js ${phoneArg} approve ${demoToken}`,
    );
    console.log(
      `  node scripts/test-whatsapp-approval-lock.js ${phoneArg} deny ${demoToken}`,
    );
  });
}

async function simulateTap(phone, action, token) {
  const pool = await getTenantPool(orgId);
  const upper = String(action || '').toUpperCase();
  if (upper !== 'APPROVE' && upper !== 'DENY') {
    throw new Error('Action must be approve or deny');
  }
  if (!token) throw new Error('Token is required for simulate tap');

  await runWithDb(pool, async () => {
    await findOrBindUser(pool, phone);
    const payload = `${upper}:${token}`;
    console.log(`Simulating ${upper} for token ${token}…`);
    const result = await whatsappApprovalService.handleIncomingMessage({
      from: phone,
      wamid: `wamid.demo.${upper.toLowerCase()}.${token}.${Date.now()}`,
      type: 'button',
      text: upper === 'APPROVE' ? 'Approve' : 'Deny',
      buttonPayload: payload,
      interactiveId: null,
    });
    console.log(result);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
