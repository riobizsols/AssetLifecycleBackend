/**
 * Quick WhatsApp Cloud API delivery test (no login UI needed).
 *
 * Usage:
 *   node scripts/test-whatsapp-send.js 919876543210
 *   node scripts/test-whatsapp-send.js 919876543210 alm_account
 *
 * Uses WHATSAPP_* from AssetLifecycleBackend/.env
 */
require('dotenv').config();

const phoneArg = String(process.argv[2] || process.env.WHATSAPP_TEST_TO || '')
  .replace(/\D/g, '');
const templateName = String(
  process.argv[3] || process.env.WHATSAPP_TEMPLATE_NOTIFICATION || 'alm_account',
).trim();

const token = process.env.WHATSAPP_ACCESS_TOKEN;
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
const version = process.env.WHATSAPP_GRAPH_VERSION || 'v21.0';
const lang = process.env.WHATSAPP_TEMPLATE_LANG || 'en';

async function main() {
  if (!token || !phoneNumberId) {
    console.error('Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID in .env');
    process.exit(1);
  }
  if (!phoneArg || phoneArg.length < 10) {
    console.error('Usage: node scripts/test-whatsapp-send.js <phoneWithCountryCode> [templateName]');
    console.error('Example: node scripts/test-whatsapp-send.js 919876543210 alm_account');
    process.exit(1);
  }

  const url = `https://graph.facebook.com/${version}/${phoneNumberId}/messages`;
  const paramCount = Number(process.argv[4] || process.env.WHATSAPP_TEST_PARAM_COUNT || 3);
  const sampleParams = [
    'ALM Test User',
    'Scrap Bay Dust Collector',
    'WhatsApp notification delivery test',
    'AGS Manufacturing',
  ].slice(0, Math.max(1, paramCount));

  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phoneArg,
    type: 'template',
    template: {
      name: templateName,
      language: { code: lang },
      components: [
        {
          type: 'body',
          parameters: sampleParams.map((text) => ({ type: 'text', text })),
        },
      ],
    },
  };

  console.log(`Sending template "${templateName}" (${lang}) to ${phoneArg}…`);
  const https = require('https');
  const payload = JSON.stringify(body);
  const json = await new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
        timeout: 30000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          let parsed = {};
          try {
            parsed = JSON.parse(data || '{}');
          } catch (_) {
            parsed = { raw: data };
          }
          resolve({ status: res.statusCode, json: parsed });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });

  if (json.status < 200 || json.status >= 300 || json.json.error) {
    console.error('FAILED');
    console.error(JSON.stringify(json.json.error || json.json, null, 2));
    process.exit(1);
  }
  console.log('SUCCESS');
  console.log(JSON.stringify(json.json, null, 2));
  console.log('Check WhatsApp on that phone for the template message.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
