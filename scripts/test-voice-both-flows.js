/**
 * End-to-end lab test for Voice Assistant (both panels).
 * Usage: node scripts/test-voice-both-flows.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const voice = require('../services/voiceAssistantService');

const ORG = process.env.WHATSAPP_TEST_ORG_ID || 'ORG004';

async function pickUser(pool) {
  const { rows } = await pool.query(
    `SELECT user_id, emp_int_id, full_name, org_id
       FROM "tblUsers"
      WHERE int_status = 1 AND org_id = $1
      ORDER BY CASE WHEN emp_int_id IS NOT NULL THEN 0 ELSE 1 END, created_on NULLS LAST
      LIMIT 1`,
    [ORG],
  );
  if (!rows[0]) throw new Error('No active user in tenant');
  return rows[0];
}

async function main() {
  const pool = await getTenantPool(ORG);
  const results = { ask: null, cm: null, errors: [] };

  await runWithDb(pool, async () => {
    const user = await pickUser(pool);
    console.log('Using user:', user.user_id, user.full_name, 'emp:', user.emp_int_id);

    // ---- Right panel: Talk to asset ----
    console.log('\n=== TALK TO ASSET ===');
    const askPhrase = 'when was the furnace last maintenance';
    const resolved = await voice.resolveAssetsFromTranscript(askPhrase, { orgId: ORG });
    console.log('Resolved query:', resolved.query);
    console.log(
      'Candidates:',
      resolved.matches.slice(0, 5).map((m) => `${m.asset_id}:${m.asset_name}`).join(', '),
    );
    if (!resolved.matches.length) {
      results.errors.push('Ask: no furnace assets found');
    } else {
      const assetId = resolved.matches[0].asset_id;
      const ask = await voice.handleAsk({
        transcript: askPhrase,
        assetId,
        orgId: ORG,
      });
      results.ask = ask;
      console.log('Spoken reply:', ask.spoken_reply);
      console.log('Facts:', JSON.stringify(ask.facts, null, 2));
      if (!ask.spoken_reply) results.errors.push('Ask: empty spoken_reply');
    }

    // ---- Left panel: Corrective maintenance draft + confirm ----
    console.log('\n=== CORRECTIVE MAINTENANCE ===');
    const cmPhrase =
      'Furnace ASS082 burner flame failed, need corrective maintenance urgently';
    let draftResult = await voice.buildCmDraft({
      transcript: cmPhrase,
      assetId: 'ASS082',
      orgId: ORG,
      userId: user.user_id,
      empIntId: user.emp_int_id,
    });
    console.log('Draft needs choice?', draftResult.needs_asset_choice);
    if (draftResult.error) {
      results.errors.push(`CM draft error: ${draftResult.error}`);
      console.log('Draft error:', draftResult.error);
    } else if (draftResult.needs_asset_choice) {
      console.log('Candidates:', draftResult.candidates?.length);
      if (draftResult.candidates?.[0]) {
        draftResult = await voice.buildCmDraft({
          transcript: cmPhrase,
          assetId: draftResult.candidates[0].asset_id,
          orgId: ORG,
          userId: user.user_id,
          empIntId: user.emp_int_id,
        });
      }
    }

    if (draftResult.draft) {
      console.log('Draft asset:', draftResult.draft.asset_id, draftResult.draft.asset_name);
      console.log('Draft reason:', draftResult.draft.atbrrc_id, draftResult.draft.reason_text);
      console.log('Confirm prompt:', draftResult.confirm_prompt);

      const created = await voice.confirmCmCreate(draftResult.draft, {
        userId: user.user_id,
        empIntId: user.emp_int_id,
        orgId: ORG,
      });
      results.cm = created;
      console.log('Created:', created.spoken_reply, 'abr_id=', created.abr_id);
      if (!created.abr_id && !created.data?.abr_id) {
        results.errors.push('CM: create returned no abr_id');
      }
    } else if (!draftResult.error) {
      results.errors.push('CM: no draft produced');
    }
  });

  console.log('\n=== SUMMARY ===');
  console.log(
    JSON.stringify(
      {
        ask_ok: Boolean(results.ask?.spoken_reply),
        cm_ok: Boolean(results.cm?.abr_id || results.cm?.data?.abr_id),
        abr_id: results.cm?.abr_id || results.cm?.data?.abr_id || null,
        errors: results.errors,
      },
      null,
      2,
    ),
  );

  if (results.errors.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
