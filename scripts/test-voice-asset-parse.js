/**
 * Quick check: asset extraction for voice ask phrases.
 * Usage: node scripts/test-voice-asset-parse.js
 */
require('dotenv').config();
const { getTenantPool } = require('../services/tenantService');
const { runWithDb } = require('../utils/dbContext');
const voice = require('../services/voiceAssistantService');

const samples = [
  'when was the "Furnace last maintenance".',
  'when was the Furnace last maintenance',
  'Furnace last maintenance',
  'last maintenance of Furnace',
  'When was the last maintenance of CNC Machining Centre',
];

async function main() {
  const pool = await getTenantPool(process.env.WHATSAPP_TEST_ORG_ID || 'ORG004');
  await runWithDb(pool, async () => {
    for (const s of samples) {
      const queries = voice.extractAssetQuery
        ? null
        : null;
      const resolved = await voice.resolveAssetsFromTranscript(s, { orgId: 'ORG004' });
      console.log('\nQ:', s);
      console.log(' query used:', resolved.query);
      console.log(
        ' matches:',
        resolved.matches.map((m) => `${m.asset_id}:${m.asset_name}`).join(', ') || '(none)',
      );
    }
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
