/**
 * Multi-case validation for Voice Assistant (Ask + CM).
 * Verifies spoken answers against DB and CM creates real ABR rows.
 *
 * Usage: node scripts/test-voice-multi-data.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const voice = require('../services/voiceAssistantService');

const ORG = process.env.WHATSAPP_TEST_ORG_ID || 'ORG004';

function fmtDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function dbLastMaint(pool, assetId) {
  const { rows } = await pool.query(
    `SELECT status, act_maint_st_date, act_main_end_date
       FROM "tblAssetMaintSch"
      WHERE asset_id = $1
        AND status IN ('CO', 'CF', 'IP', 'IN', 'AP')
      ORDER BY COALESCE(act_main_end_date, act_maint_st_date, created_on) DESC NULLS LAST
      LIMIT 1`,
    [assetId],
  );
  if (rows[0]) {
    return {
      status: rows[0].status,
      date: fmtDate(rows[0].act_main_end_date || rows[0].act_maint_st_date),
    };
  }
  // Same fallback as voiceAssistantService.getLastMaintenance
  const wf = await pool.query(
    `SELECT status, pl_sch_date, act_sch_date
       FROM "tblWFAssetMaintSch_H"
      WHERE asset_id = $1
      ORDER BY COALESCE(act_sch_date, pl_sch_date, created_on) DESC NULLS LAST
      LIMIT 1`,
    [assetId],
  );
  if (!wf.rows[0]) return null;
  return {
    status: wf.rows[0].status,
    date: fmtDate(wf.rows[0].act_sch_date || wf.rows[0].pl_sch_date),
  };
}

async function dbAssetExists(pool, assetId) {
  const { rows } = await pool.query(
    `SELECT asset_id, text, current_status FROM "tblAssets" WHERE asset_id = $1`,
    [assetId],
  );
  return rows[0] || null;
}

async function dbAbr(pool, abrId) {
  const { rows } = await pool.query(
    `SELECT abr_id, asset_id, description, status FROM "tblAssetBRDet" WHERE abr_id = $1`,
    [abrId],
  );
  return rows[0] || null;
}

async function main() {
  const pool = await getTenantPool(ORG);
  const report = [];

  await runWithDb(pool, async () => {
    const userQ = await pool.query(
      `SELECT user_id, emp_int_id, full_name FROM "tblUsers"
        WHERE int_status = 1 AND org_id = $1 AND emp_int_id IS NOT NULL
        ORDER BY created_on NULLS LAST LIMIT 1`,
      [ORG],
    );
    const user = userQ.rows[0];
    if (!user) throw new Error('No user with emp_int_id');

    // Pick diverse assets that exist
    const assetQ = await pool.query(
      `SELECT asset_id, text AS asset_name, current_status
         FROM "tblAssets"
        WHERE org_id = $1
          AND (
            text ILIKE '%furnace%' OR text ILIKE '%cnc%' OR text ILIKE '%press%'
            OR text ILIKE '%reheat%' OR text ILIKE '%dust%'
          )
        ORDER BY text, asset_id
        LIMIT 12`,
      [ORG],
    );
    const assets = assetQ.rows;
    if (assets.length < 2) throw new Error('Need at least 2 sample assets');

    console.log(`User ${user.user_id} · sample assets ${assets.length}\n`);

    // -------- ASK cases (multiple phrasings + assets) --------
    const askCases = [
      {
        name: 'Ask last maint — Furnace by name',
        transcript: 'when was the furnace last maintenance',
        expectFocus: 'last',
      },
      {
        name: 'Ask last maint — of Furnace',
        transcript: 'last maintenance of Furnace',
        expectFocus: 'last',
      },
      {
        name: 'Ask status — Furnace',
        transcript: 'what is the status of Furnace',
        expectFocus: 'status',
      },
      {
        name: 'Ask upcoming — CNC',
        transcript: 'when is the next maintenance of CNC Machining Centre',
        expectFocus: 'upcoming',
      },
      {
        name: 'Ask overview — Hydraulic Press',
        transcript: 'tell me about Hydraulic Press',
        expectFocus: 'overview',
      },
    ];

    for (const c of askCases) {
      const row = { suite: 'ASK', name: c.name, ok: false, detail: '' };
      try {
        const resolved = await voice.resolveAssetsFromTranscript(c.transcript, { orgId: ORG });
        if (!resolved.matches.length) {
          row.detail = `no asset match for "${c.transcript}" (query=${resolved.query})`;
          report.push(row);
          continue;
        }
        const assetId = resolved.matches[0].asset_id;
        const ask = await voice.handleAsk({
          transcript: c.transcript,
          assetId,
          orgId: ORG,
        });

        if (!ask.spoken_reply) {
          row.detail = 'empty spoken_reply';
          report.push(row);
          continue;
        }
        if (c.expectFocus && ask.focus !== c.expectFocus) {
          row.detail = `focus expected ${c.expectFocus} got ${ask.focus}`;
          // soft fail — still check facts
        }

        const dbAsset = await dbAssetExists(pool, assetId);
        const dbLast = await dbLastMaint(pool, assetId);

        const checks = [];
        if (!dbAsset) checks.push('asset missing in DB');
        if (ask.facts?.asset_id !== assetId) checks.push('facts.asset_id mismatch');
        if (c.expectFocus === 'last' || ask.focus === 'last') {
          const voiceDate = ask.facts?.last_maintenance?.date || null;
          const voiceStatus = ask.facts?.last_maintenance?.status || null;
          if (dbLast) {
            if (voiceDate !== dbLast.date) {
              checks.push(`last date voice=${voiceDate} db=${dbLast.date}`);
            }
            if (voiceStatus !== dbLast.status) {
              checks.push(`last status voice=${voiceStatus} db=${dbLast.status}`);
            }
          } else if (voiceDate) {
            checks.push(`voice has last date but DB has none`);
          }
        }
        if (c.expectFocus === 'status' || ask.focus === 'status') {
          if (
            ask.facts?.current_status &&
            dbAsset?.current_status &&
            ask.facts.current_status !== dbAsset.current_status
          ) {
            checks.push(
              `status voice=${ask.facts.current_status} db=${dbAsset.current_status}`,
            );
          }
        }

        row.ok = checks.length === 0;
        row.detail = row.ok
          ? `${assetId} · ${ask.spoken_reply.slice(0, 100)}`
          : checks.join('; ');
        if (!row.ok && ask.focus !== c.expectFocus && checks.length === 0) {
          row.ok = true;
          row.detail += ` (focus ${ask.focus})`;
        }
      } catch (err) {
        row.detail = err.message;
      }
      report.push(row);
      console.log(`${row.ok ? 'PASS' : 'FAIL'} [ASK] ${row.name} — ${row.detail}`);
    }

    // -------- ASK pinned assets (explicit IDs) --------
    for (const a of assets.slice(0, 5)) {
      const row = { suite: 'ASK_PINNED', name: `Pinned ask ${a.asset_id}`, ok: false, detail: '' };
      try {
        const ask = await voice.handleAsk({
          transcript: `when was the last maintenance of ${a.asset_name}`,
          assetId: a.asset_id,
          orgId: ORG,
        });
        const dbLast = await dbLastMaint(pool, a.asset_id);
        const voiceDate = ask.facts?.last_maintenance?.date || null;
        const dbDate = dbLast?.date || null;
        if (ask.facts?.asset_id !== a.asset_id) {
          row.detail = 'wrong asset in facts';
        } else if (voiceDate !== dbDate) {
          row.detail = `date voice=${voiceDate} db=${dbDate}`;
        } else {
          row.ok = true;
          row.detail = `${a.asset_name} last=${voiceDate || 'none'} status=${ask.facts?.current_status}`;
        }
      } catch (err) {
        row.detail = err.message;
      }
      report.push(row);
      console.log(`${row.ok ? 'PASS' : 'FAIL'} [ASK_PINNED] ${row.name} — ${row.detail}`);
    }

    // -------- CM cases (multiple assets) --------
    const cmTargets = assets.filter((a) => /furnace|cnc|press|reheat/i.test(a.asset_name)).slice(0, 4);
    for (const a of cmTargets) {
      const row = { suite: 'CM', name: `CM create ${a.asset_id}`, ok: false, detail: '' };
      try {
        const transcript = `${a.asset_name} ${a.asset_id} abnormal noise detected, raise corrective maintenance`;
        const draftWrap = await voice.buildCmDraft({
          transcript,
          assetId: a.asset_id,
          orgId: ORG,
          userId: user.user_id,
          empIntId: user.emp_int_id,
        });
        if (draftWrap.error) {
          row.detail = draftWrap.error;
          report.push(row);
          console.log(`FAIL [CM] ${row.name} — ${row.detail}`);
          continue;
        }
        if (!draftWrap.draft) {
          row.detail = draftWrap.message || 'no draft';
          report.push(row);
          console.log(`FAIL [CM] ${row.name} — ${row.detail}`);
          continue;
        }
        if (draftWrap.draft.asset_id !== a.asset_id) {
          row.detail = `draft asset ${draftWrap.draft.asset_id} != ${a.asset_id}`;
          report.push(row);
          console.log(`FAIL [CM] ${row.name} — ${row.detail}`);
          continue;
        }

        const created = await voice.confirmCmCreate(draftWrap.draft, {
          userId: user.user_id,
          empIntId: user.emp_int_id,
          orgId: ORG,
        });
        const abrId = created.abr_id;
        if (!abrId) {
          row.detail = 'missing abr_id';
          report.push(row);
          console.log(`FAIL [CM] ${row.name} — ${row.detail}`);
          continue;
        }
        const abr = await dbAbr(pool, abrId);
        if (!abr) {
          row.detail = `${abrId} not in DB`;
        } else if (abr.asset_id !== a.asset_id) {
          row.detail = `${abrId} asset mismatch ${abr.asset_id}`;
        } else if (!String(abr.description || '').includes('Voice')) {
          row.detail = `${abrId} description missing [Voice] tag`;
        } else {
          row.ok = true;
          row.detail = `${abrId} status=${abr.status} asset=${abr.asset_id}`;
        }
      } catch (err) {
        row.detail = err.message;
      }
      report.push(row);
      console.log(`${row.ok ? 'PASS' : 'FAIL'} [CM] ${row.name} — ${row.detail}`);
    }
  });

  const passed = report.filter((r) => r.ok).length;
  const failed = report.filter((r) => !r.ok).length;
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({ total: report.length, passed, failed }, null, 2));
  if (failed) {
    console.log('\nFailed cases:');
    report.filter((r) => !r.ok).forEach((r) => console.log(` - [${r.suite}] ${r.name}: ${r.detail}`));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
