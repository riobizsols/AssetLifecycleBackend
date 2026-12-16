/**
 * Send an Approve/Deny WhatsApp approval template for delivery testing.
 *
 * Usage:
 *   node scripts/test-whatsapp-approval.js 919677898085
 *   node scripts/test-whatsapp-approval.js 919677898085 maintainence_approval
 */
require('dotenv').config();
const https = require('https');
const crypto = require('crypto');

const phoneArg = String(process.argv[2] || '').replace(/\D/g, '');
const templateName = String(
  process.argv[3] || process.env.WHATSAPP_TEMPLATE_APPROVAL || 'maintainence_approval',
).trim();
const paramCount = Number(process.argv[4] || 2);

const token = process.env.WHATSAPP_ACCESS_TOKEN;
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
const version = process.env.WHATSAPP_GRAPH_VERSION || 'v21.0';
const lang = process.env.WHATSAPP_TEMPLATE_LANG || 'en';

function postJson(url, body) {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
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
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          let json = {};
          try {
            json = JSON.parse(data || '{}');
          } catch (_) {
            json = { raw: data };
          }
          resolve({ status: res.statusCode, json });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function main() {
  if (!token || !phoneNumberId) {
    console.error('Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID');
    process.exit(1);
  }
  if (!phoneArg || phoneArg.length < 10) {
    console.error('Usage: node scripts/test-whatsapp-approval.js <phone> [template] [paramCount]');
    process.exit(1);
  }

  const testToken = crypto.randomBytes(8).toString('hex');
  // Matches Utility templates: name, asset, role[, planned date / reason]
  const sample = [
    'ALM Test User',
    'Scrap Bay Dust Collector',
    'System Administrator',
    '15/12/2026',
  ].slice(0, Math.max(1, paramCount));

  const components = [
    {
      type: 'body',
      parameters: sample.map((text) => ({ type: 'text', text })),
    },
    {
      type: 'button',
      sub_type: 'quick_reply',
      index: '0',
      parameters: [{ type: 'payload', payload: `APPROVE:${testToken}` }],
    },
    {
      type: 'button',
      sub_type: 'quick_reply',
      index: '1',
      parameters: [{ type: 'payload', payload: `DENY:${testToken}` }],
    },
  ];

  const url = `https://graph.facebook.com/${version}/${phoneNumberId}/messages`;
  const body = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phoneArg,
    type: 'template',
    template: {
      name: templateName,
      language: { code: lang },
      components,
    },
  };

  console.log(`Sending approval template "${templateName}" to ${phoneArg}…`);
  console.log(`Test token: ${testToken}`);
  const result = await postJson(url, body);
  if (result.status < 200 || result.status >= 300 || result.json.error) {
    console.error('FAILED');
    console.error(JSON.stringify(result.json.error || result.json, null, 2));
    process.exit(1);
  }
  console.log('SUCCESS');
  console.log(JSON.stringify(result.json, null, 2));
  console.log('Open WhatsApp and tap Approve or Deny on the message.');
  console.log(
    'Note: button replies only update ALM if webhook is configured; this test checks delivery of Approve/Deny buttons.',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
