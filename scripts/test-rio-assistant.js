/**
 * Validate RIO AI Assistant chat tools against sample ORG004 data.
 * Usage: node scripts/test-rio-assistant.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const rio = require('../services/rioAssistantService');

const ORG = process.env.WHATSAPP_TEST_ORG_ID || 'ORG004';

const cases = [];

function expect(label, ok, detail = '') {
  cases.push({ label, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${label}]${detail ? ` — ${detail}` : ''}`);
}

async function turn(message, extra = {}) {
  return rio.handleChat({
    message,
    userCtx: {
      userId: 'USR004',
      empIntId: 'EMP_INT_0004',
      orgId: ORG,
      hasSuperAccess: true,
    },
    ...extra,
  });
}

async function main() {
  const pool = await getTenantPool(ORG);
  await runWithDb(pool, async () => {
    // 1) Help / greeting
    {
      const r = await turn('hello');
      expect(
        'help-hello',
        r.intent === 'help' && /find a screen|ask an asset|attention/i.test(r.reply || ''),
        `intent=${r.intent}`,
      );
    }

    // 2) Navigate — demand forecast
    {
      const r = await turn('Where is demand forecast?');
      expect(
        'nav-forecast',
        r.intent === 'navigate' &&
          (r.links || []).some((l) => l.path === '/spare-part-management') &&
          /forecast/i.test(r.reply || ''),
        `intent=${r.intent} links=${JSON.stringify(r.links)}`,
      );
    }

    // 3) Navigate — asset health
    {
      const r = await turn('Where is asset health?');
      expect(
        'nav-health',
        r.intent === 'navigate' &&
          (r.links || []).some((l) => l.path === '/assets') &&
          /health/i.test(r.reply || ''),
        `intent=${r.intent}`,
      );
    }

    // 4) Navigate — voice should point to mic in RIO AI (no separate page required)
    {
      const r = await turn('Where is voice assistant?');
      expect(
        'nav-voice',
        r.intent === 'navigate' && /mic/i.test(r.reply || ''),
        `intent=${r.intent} reply=${String(r.reply).slice(0, 80)}`,
      );
    }

    // 5) Ops summary
    {
      const r = await turn('What needs my attention?');
      expect(
        'ops-summary',
        r.intent === 'ops_summary' &&
          /open breakdowns/i.test(r.reply || '') &&
          r.facts &&
          typeof r.facts.open_breakdowns === 'number',
        `intent=${r.intent} open_br=${r.facts?.open_breakdowns}`,
      );
    }

    // 6) Ask asset — Furnace (may need choice)
    {
      const r = await turn('Ask Furnace last maintenance');
      const okAsk =
        r.intent === 'ask_asset' &&
        (r.needs_asset_choice
          ? Array.isArray(r.candidates) && r.candidates.length > 0
          : /furnace|maintenance/i.test(r.reply || ''));
      expect(
        'ask-furnace',
        okAsk,
        r.needs_asset_choice
          ? `candidates=${r.candidates.length}`
          : `reply=${String(r.reply).slice(0, 100)}`,
      );

      // 6b) Pick first Furnace candidate if needed
      if (r.needs_asset_choice && r.candidates?.[0]) {
        const pick = await turn(r.candidates[0].asset_name || 'status', {
          action: 'select_asset',
          assetId: r.candidates[0].asset_id,
          pendingIntent: 'ask_asset',
          message: 'Ask Furnace last maintenance',
        });
        expect(
          'ask-furnace-pick',
          pick.intent === 'ask_asset' &&
            !pick.needs_asset_choice &&
            /maintenance|status|furnace|don't have/i.test(pick.reply || ''),
          `reply=${String(pick.reply).slice(0, 120)}`,
        );
      }
    }

    // 7) Ask by exact-ish phrasing
    {
      const r = await turn('when was the last maintenance of CNC');
      expect(
        'ask-cnc',
        r.intent === 'ask_asset' &&
          (r.needs_asset_choice || /CNC|maintenance|Machining/i.test(r.reply || '')),
        r.needs_asset_choice
          ? `candidates=${r.candidates?.length}`
          : `reply=${String(r.reply).slice(0, 100)}`,
      );
    }

    // 8) CM must be disabled (hidden)
    {
      const r = await turn('Create CM for Furnace overheating');
      expect(
        'cm-disabled',
        r.intent === 'create_cm' &&
          /turned off|disabled|not available|for now/i.test(r.reply || '') &&
          !r.needs_confirm &&
          !r.draft?.atbrrc_id,
        `intent=${r.intent} reply=${String(r.reply).slice(0, 100)}`,
      );
    }

    // 9) confirm_cm action also blocked
    {
      const r = await turn('confirm', {
        action: 'confirm_cm',
        draft: {
          asset_id: 'ASS084',
          atbrrc_id: 'ATBRRC001',
          description: 'should not create',
          source: 'rio_ai_assistant',
        },
      });
      expect(
        'cm-confirm-blocked',
        /turned off|disabled|for now/i.test(r.reply || '') && !r.result?.abr_id,
        `reply=${String(r.reply).slice(0, 80)} abr=${r.result?.abr_id || 'none'}`,
      );
    }

    // 10) Suggestions should not include Create CM
    {
      const hasCm = (rio.QUICK_SUGGESTIONS || []).some((s) => /create cm|corrective/i.test(s));
      expect('suggestions-no-cm', !hasCm, `suggestions=${JSON.stringify(rio.QUICK_SUGGESTIONS)}`);
      expect('cm-flag-off', rio.CM_ENABLED === false, `CM_ENABLED=${rio.CM_ENABLED}`);
    }

    const failed = cases.filter((c) => !c.ok);
    console.log('\n=== SUMMARY ===');
    console.log(JSON.stringify({ total: cases.length, passed: cases.length - failed.length, failed: failed.length }, null, 2));
    if (failed.length) {
      console.log('Failed:', failed.map((f) => f.label).join(', '));
      process.exitCode = 1;
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
