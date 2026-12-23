/**
 * AI Voice assistant tools for all RIO tenants.
 * - Corrective maintenance draft/create from spoken issue
 * - Asset Q&A ("talk to the asset")
 *
 * Speech-to-text runs in the browser; this service understands transcripts.
 */
const { getDbFromContext } = require('../utils/dbContext');
const reportbreakdownModel = require('../models/reportbreakdownModel');

function getDb() {
  return getDbFromContext();
}

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\w\s/-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fix common typos so "create maintainence" still matches maintenance intents. */
function normalizeTranscript(value) {
  return normalizeText(value)
    .replace(/\bmaintainence\b/g, 'maintenance')
    .replace(/\bmaintenence\b/g, 'maintenance')
    .replace(/\bmaintainance\b/g, 'maintenance')
    .replace(/\bfurance\b/g, 'furnace')
    .replace(/\bfurnacee\b/g, 'furnace');
}

function detectIntent(transcript) {
  const t = normalizeTranscript(transcript);
  if (!t) return { intent: 'unknown', confidence: 0 };

  const cmHints =
    /\b(create|raise|report|log|open|schedule|start)\b.*\b(breakdown|corrective|maintenance|issue|problem|fault|failure)\b|\b(breakdown|corrective maintenance|cm)\b|\b(not working|broke|broken|down|stopped|overheating|leaking)\b|\bi would like to create\b.*\bmaint/;
  const askHints =
    /\b(when|what|how|why|reason|status|last|next|upcoming|history|tell me|ask)\b|\blast maintenance\b|\bnext maintenance\b|\bwent for\b|\bgone for\b/;

  // Create/schedule maintenance takes priority over generic ask
  if (cmHints.test(t) && !/\blast maintenance\b|\bwhen was\b|\bwhy\b.*\bmaint/.test(t)) {
    return { intent: 'create_cm', confidence: 0.85 };
  }
  if (askHints.test(t)) {
    return { intent: 'ask_asset', confidence: 0.8 };
  }
  // Default: treat as CM description if it looks like a problem statement
  if (/\b(issue|problem|fault|fail|alarm|error|noise|vibration|temperature)\b/.test(t)) {
    return { intent: 'create_cm', confidence: 0.55 };
  }
  return { intent: 'ask_asset', confidence: 0.5 };
}

async function searchAssetsByPhrase(phrase, { limit = 8, orgId } = {}) {
  const q = String(phrase || '').trim();
  if (!q) return [];
  const db = getDb();
  const assetIdExact = /^ASS\d+$/i.test(q) ? q.toUpperCase() : null;
  const serialExact = /^\d{6,}$/.test(q) ? q : null;

  const run = async (withOrg) => {
    // Exact asset_id / serial first (chat often asks "ASS020" or "01621100008")
    if (assetIdExact || serialExact) {
      const params = [assetIdExact || serialExact, limit];
      let sql = `
        SELECT a.asset_id, a.text AS asset_name, a.serial_number, a.asset_type_id,
               a.current_status, a.branch_id, a.location, a.org_id,
               at.text AS asset_type_name
          FROM "tblAssets" a
          LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
         WHERE (
            ${assetIdExact ? 'UPPER(a.asset_id) = UPPER($1)' : 'a.serial_number = $1'}
         )`;
      if (withOrg && orgId) {
        params.push(orgId);
        sql += ` AND a.org_id = $${params.length}`;
      }
      sql += ` LIMIT $2`;
      const exact = await db.query(sql, params);
      if (exact.rows.length) return exact.rows;
    }

    const params = [`%${q}%`, limit];
    let sql = `
      SELECT a.asset_id, a.text AS asset_name, a.serial_number, a.asset_type_id,
             a.current_status, a.branch_id, a.location, a.org_id,
             at.text AS asset_type_name
        FROM "tblAssets" a
        LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
       WHERE (
          a.text ILIKE $1 OR a.serial_number ILIKE $1 OR a.asset_id ILIKE $1
          OR COALESCE(a.description, '') ILIKE $1 OR COALESCE(a.location, '') ILIKE $1
          OR COALESCE(at.text, '') ILIKE $1
       )`;
    if (withOrg && orgId) {
      params.push(orgId);
      sql += ` AND a.org_id = $${params.length}`;
    }
    sql += ` ORDER BY
        CASE WHEN a.text ILIKE $1 THEN 0 ELSE 1 END,
        a.text ASC
      LIMIT $2`;
    const { rows } = await db.query(sql, params);
    return rows;
  };

  // Tenant DB is already scoped; org filter is best-effort only
  let rows = await run(Boolean(orgId));
  if (!rows.length && orgId) rows = await run(false);
  return rows;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'when',
  'was',
  'were',
  'is',
  'are',
  'what',
  'whats',
  'how',
  'who',
  'which',
  'of',
  'for',
  'on',
  'to',
  'in',
  'at',
  'my',
  'me',
  'please',
  'tell',
  'about',
  'last',
  'next',
  'upcoming',
  'previous',
  'maintenance',
  'maint',
  'service',
  'status',
  'history',
  'date',
  'time',
  'ask',
  'show',
  'give',
  'need',
  'needs',
  'create',
  'raise',
  'report',
  'corrective',
  'breakdown',
  'issue',
  'problem',
  'asset',
  'machine',
  'equipment',
  'cm',
  'urgent',
  'urgently',
  'why',
  'did',
  'does',
  'do',
  'this',
  'that',
  'have',
  'has',
  'had',
  'went',
  'gone',
  'go',
  'going',
  'because',
  'reason',
  'maintainance', // common misspelling
  'maintenance',
  'maint',
]);

/**
 * Build ranked search phrases from a spoken/typed question.
 * Handles: when was the "Furnace last maintenance" → Furnace
 */
function extractAssetQueries(transcript) {
  const raw = String(transcript || '')
    .replace(/[“”"']/g, ' ')
    .replace(/[?.!,;:]+/g, ' ')
    .replace(/\bmaintainence\b/gi, 'maintenance')
    .replace(/\bmaintenence\b/gi, 'maintenance')
    .replace(/\bmaintainance\b/gi, 'maintenance')
    .replace(/\bfurance\b/gi, 'furnace')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return [];

  const queries = [];
  const push = (q) => {
    const v = String(q || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (v.length >= 2 && !queries.some((x) => x.toLowerCase() === v.toLowerCase())) {
      queries.push(v);
    }
  };

  // Prefer explicit asset ids / serials from the sentence
  const idMatches = raw.match(/\bASS\d+\b/gi) || [];
  for (const id of idMatches) push(id.toUpperCase());
  const serialMatches = raw.match(/\b\d{6,}\b/g) || [];
  for (const sn of serialMatches) push(sn);

  const patterns = [
    /(?:last|next|upcoming|previous)\s+maintenance\s+(?:of|for|on)\s+(?:the\s+)?(.+)$/i,
    /(?:maintenance|maintainance|status|history)\s+(?:of|for|on)\s+(?:the\s+)?(.+)$/i,
    /(?:of|for|on|about)\s+(?:the\s+)?([A-Za-z0-9][\w\s-]{1,60})$/i,
    /(?:asset|machine|equipment)\s+([A-Za-z0-9][\w\s-]{1,40})/i,
    /(?:when\s+was\s+(?:the\s+)?)([A-Za-z0-9][\w\s-]{1,40}?)\s+last\s+maintenance/i,
    /(?:the\s+)([A-Za-z0-9][\w-]{2,40})\s+last\s+maintenance/i,
    /^([A-Za-z][\w\s-]{1,40}?)\s+(?:is|was|has|needs|not working|down|broke|broken|overheating|leaking)/i,
    /(?:why|reason).{0,40}?(?:asset|machine)?\s*(ASS\d+|\d{6,}|[A-Za-z][\w-]{2,40})/i,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m?.[1]) {
      // strip trailing question words still attached
      push(
        m[1]
          .replace(/\b(last|next|maintenance|maintainance|status|history|date|why|went|gone)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      );
      push(m[1].trim());
    }
  }

  // Significant tokens after removing stop words (e.g. Furnace, CNC, Hydraulic)
  // Keep asset ids and long numeric serials even if "digit-only"
  const tokens = raw
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => {
      if (!w) return false;
      if (/^ASS\d+$/i.test(w) || /^\d{6,}$/.test(w)) return true;
      if (STOP_WORDS.has(w.toLowerCase())) return false;
      if (/^\d+$/.test(w)) return false;
      return true;
    });
  if (tokens.length) {
    push(tokens.join(' '));
    for (const tok of tokens) push(tok);
    if (tokens.length >= 2) push(`${tokens[0]} ${tokens[1]}`);
  }

  return queries;
}

/** @deprecated use extractAssetQueries — kept for callers expecting a single string */
function extractAssetQuery(transcript) {
  return extractAssetQueries(transcript)[0] || '';
}

async function resolveAssetsFromTranscript(transcript, { orgId } = {}) {
  const queries = extractAssetQueries(transcript);
  // Prefer exact ids/serials, then short name-like queries
  const ranked = [...queries].sort((a, b) => {
    const score = (q) => {
      if (/^ASS\d+$/i.test(q)) return 0;
      if (/^\d{6,}$/.test(q)) return 1;
      return 10 + q.split(/\s+/).length;
    };
    const sa = score(a);
    const sb = score(b);
    if (sa !== sb) return sa - sb;
    return a.length - b.length;
  });
  const byId = new Map();
  let usedQuery = ranked[0] || '';

  for (const q of ranked) {
    if (!q) continue;
    if (STOP_WORDS.has(q.toLowerCase()) && !/^ASS\d+$/i.test(q) && !/^\d{6,}$/.test(q)) {
      continue;
    }
    const rows = await searchAssetsByPhrase(q, { orgId, limit: 8 });
    if (rows.length) {
      usedQuery = q;
      for (const row of rows) {
        if (row?.asset_id) byId.set(row.asset_id, row);
      }
      // Exact id/serial or single strong hit — stop
      if (
        rows.length === 1 ||
        /^ASS\d+$/i.test(q) ||
        /^\d{6,}$/.test(q) ||
        q.split(/\s+/).length === 1
      ) {
        break;
      }
    }
  }

  return { query: usedQuery, matches: Array.from(byId.values()) };
}

async function getLastMaintenance(assetId) {
  const db = getDb();
  // Note: end column is act_main_end_date (not act_maint_end_date) in tblAssetMaintSch
  const { rows } = await db.query(
    `SELECT ams.ams_id, ams.status, ams.act_maint_st_date, ams.act_main_end_date,
            ams.notes, ams.maint_notes, ams.maint_type_id, ams.wo_id, ams.wfamsh_id, ams.created_on,
            mt.text AS maint_type_name
       FROM "tblAssetMaintSch" ams
       LEFT JOIN "tblMaintTypes" mt ON mt.maint_type_id = ams.maint_type_id
      WHERE ams.asset_id = $1
        AND ams.status IN ('CO', 'CF', 'IP', 'IN', 'AP')
      ORDER BY COALESCE(ams.act_main_end_date, ams.act_maint_st_date, ams.created_on) DESC NULLS LAST
      LIMIT 1`,
    [assetId],
  );
  if (rows[0]) {
    return {
      source: 'schedule',
      ...rows[0],
      act_maint_end_date: rows[0].act_main_end_date,
    };
  }

  const wf = await db.query(
    `SELECT wfamsh_id, status, pl_sch_date, act_sch_date, created_on
       FROM "tblWFAssetMaintSch_H"
      WHERE asset_id = $1
      ORDER BY COALESCE(act_sch_date, pl_sch_date, created_on) DESC NULLS LAST
      LIMIT 1`,
    [assetId],
  );
  return wf.rows[0] ? { source: 'workflow', ...wf.rows[0] } : null;
}

async function getOpenBreakdowns(assetId) {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT b.abr_id, b.status, b.description, b.created_on, b.decision_code, b.atbrrc_id,
            r.text AS reason_text
       FROM "tblAssetBRDet" b
       LEFT JOIN "tblATBRReasonCodes" r ON r.atbrrc_id = b.atbrrc_id
      WHERE b.asset_id = $1
        AND COALESCE(b.status, '') NOT IN ('CO', 'CF', 'CA', 'CL')
      ORDER BY b.created_on DESC
      LIMIT 5`,
    [assetId],
  );
  return rows;
}

async function getLatestBreakdownAny(assetId) {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT b.abr_id, b.status, b.description, b.created_on, b.decision_code, b.atbrrc_id,
            r.text AS reason_text
       FROM "tblAssetBRDet" b
       LEFT JOIN "tblATBRReasonCodes" r ON r.atbrrc_id = b.atbrrc_id
      WHERE b.asset_id = $1
      ORDER BY b.created_on DESC
      LIMIT 1`,
    [assetId],
  );
  return rows[0] || null;
}

function buildWhyMaintenanceReply({ name, last, breakdown }) {
  const when =
    formatDate(
      last?.act_maint_end_date ||
        last?.act_maint_st_date ||
        last?.act_sch_date ||
        last?.pl_sch_date ||
        breakdown?.created_on,
    ) || null;
  const maintType = last?.maint_type_name || null;
  const notes = String(last?.maint_notes || last?.notes || '').trim();
  const reasonCode = breakdown?.reason_text || null;
  const issue = String(breakdown?.description || '')
    .replace(/^\[(Voice|RIO AI)\]\s*/i, '')
    .trim();

  const parts = [`Hi, I'm ${name}.`];
  if (when) parts.push(`I went for maintenance around ${when}.`);
  else parts.push(`Here's why I was sent for maintenance.`);

  if (maintType) parts.push(`Type: ${maintType}.`);
  if (notes) parts.push(`Reason: ${notes}.`);
  else if (reasonCode) parts.push(`Reason: ${reasonCode}.`);
  else if (issue) parts.push(`Reported issue: ${issue}.`);
  else parts.push(`No detailed reason is on file yet.`);

  if (last?.status) parts.push(`Maintenance status: ${last.status}.`);
  else if (breakdown?.status) parts.push(`Breakdown status: ${breakdown.status} (${breakdown.abr_id}).`);

  return parts.join(' ');
}

function normalizeReasonRows(codes) {
  const list = Array.isArray(codes) ? codes : codes?.rows || [];
  return list
    .filter((c) => c?.atbrrc_id && c?.text)
    .map((c) => ({ atbrrc_id: c.atbrrc_id, text: String(c.text).trim() }));
}

async function listReasonCodes(assetTypeId, orgId) {
  if (!assetTypeId) return [];
  const codes = await reportbreakdownModel.getBreakdownReasonCodes(orgId, assetTypeId);
  return normalizeReasonRows(codes);
}

async function listOrgReasonCodes(orgId) {
  const codes = await reportbreakdownModel.getBreakdownReasonCodes(orgId, null);
  return normalizeReasonRows(codes);
}

/** Database still needs a reason code. The user's typed reason stays the description. */
function resolveReasonCode(userText, typeCodes, orgCodes) {
  const pool = typeCodes.length ? typeCodes : orgCodes;
  if (!pool.length) return null;
  return (
    matchReasonCode(userText, pool) ||
    pool.find((c) => /other|general|misc/i.test(String(c.text || ''))) ||
    pool[0]
  );
}

function compactReason(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Drop the create-maintenance request itself so leftover words can be the user's reason. */
function extractUserBreakdownReason(transcript, asset) {
  let t = String(transcript || '');
  if (asset?.asset_id) {
    t = t.replace(new RegExp(String(asset.asset_id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ' ');
  }
  if (asset?.asset_name) {
    t = t.replace(new RegExp(String(asset.asset_name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ' ');
  }
  t = t
    .replace(
      /\b(i|we|you|please|can|could|would|like|want|need|to|for|a|an|the|create|creating|raise|schedule|open|make|corrective|maintenance|maintainence|maintanence|maint|breakdown|report|cm)\b/gi,
      ' ',
    )
    .replace(/[^a-z0-9\s/-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length < 4) return '';
  return t;
}

function matchReasonCode(userText, codes) {
  const q = compactReason(userText);
  if (!q || !codes?.length) return null;
  let best = null;
  let bestScore = 0;
  for (const code of codes) {
    const name = compactReason(code.text);
    if (!name) continue;
    let score = 0;
    if (q === name) score = 100;
    else if (q.includes(name) || name.includes(q)) score = 80;
    else {
      const tokens = String(userText || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2);
      const hits = tokens.filter((w) => String(code.text).toLowerCase().includes(w)).length;
      if (tokens.length && hits === tokens.length) score = 70;
      else if (hits >= 2) score = 55;
    }
    if (score > bestScore) {
      bestScore = score;
      best = code;
    }
  }
  return bestScore >= 70 ? best : null;
}

function reasonChoices(codes, { typeHere = true } = {}) {
  const list = [];
  if (typeHere) {
    list.push({
      kind: 'reason_type',
      id: 'type_here',
      label: 'Type here',
      action: 'type_cm_reason',
    });
  }
  for (const c of codes || []) {
    list.push({
      kind: 'reason',
      id: c.atbrrc_id,
      label: c.text,
      action: 'select_cm_reason',
    });
  }
  return list;
}

function askReasonReply(asset, codes, note) {
  const lines = [];
  if (note) lines.push(note, '');
  lines.push(
    `What is the reason for the breakdown on **${asset.asset_name || asset.asset_id}** (${asset.asset_id})?`,
    'Choose a reason code, or tap **Type here** to enter your reason.',
  );
  return lines.join('\n');
}

/**
 * Apply a user-provided breakdown reason to a CM draft.
 * Free text is kept as the reason. A reason code is used only when the user picks or clearly names one.
 */
async function applyCmReason(draft, { message, reasonId } = {}) {
  const typeCodes = draft?.reason_codes?.length
    ? draft.reason_codes
    : await listReasonCodes(draft?.asset_type_id, draft?.org_id);
  const orgCodes = typeCodes.length ? [] : await listOrgReasonCodes(draft?.org_id);
  const codes = typeCodes.length ? typeCodes : orgCodes;
  if (!codes.length) {
    return { error: 'No breakdown reason codes configured for this asset type. Add reason codes first.' };
  }

  const typed = String(message || '').trim();
  let code = null;
  if (reasonId) code = codes.find((c) => String(c.atbrrc_id) === String(reasonId)) || null;

  const priorReason = String(draft?.user_reason || '').trim();
  const userReason = priorReason || (code && reasonId ? code.text : typed);

  if (!userReason) {
    return {
      needs_reason: true,
      draft: { ...draft, step: 'reason', awaiting_reason: true, reason_codes: typeCodes },
      reply: askReasonReply(draft, typeCodes, 'Please type the breakdown reason, or choose a reason code.'),
      choices: reasonChoices(typeCodes),
      choice_prompt: 'Reason',
    };
  }

  // A typed reason is enough. Do not ask the user to pick a code again.
  if (!code) code = resolveReasonCode(userReason, typeCodes, orgCodes);
  if (!code) {
    return { error: 'No breakdown reason codes configured for this asset type. Add reason codes first.' };
  }

  const nextDraft = {
    ...draft,
    step: 'confirm',
    awaiting_reason: false,
    user_reason: userReason,
    description: userReason,
    atbrrc_id: code.atbrrc_id,
    reason_text: code.text,
    reason_codes: typeCodes,
  };
  const confirm_prompt = [
    `Create corrective maintenance for ${draft.asset_name} (${draft.asset_id})?`,
    `Reason: ${userReason}`,
    'Confirm to create, or Cancel.',
  ].join('\n');

  return {
    needs_reason: false,
    needs_confirm: true,
    draft: nextDraft,
    confirm_prompt,
    reply: confirm_prompt,
  };
}

function formatDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function answerAsAsset({ asset, transcript }) {
  const t = normalizeText(transcript);
  const name = asset.asset_name || asset.asset_id;
  const upcoming = await reportbreakdownModel.getUpcomingMaintenanceDate(asset.asset_id);
  const last = await getLastMaintenance(asset.asset_id);
  const open = await getOpenBreakdowns(asset.asset_id);
  const latestBr = await getLatestBreakdownAny(asset.asset_id);

  let focus = 'overview';
  if (
    /\bwhy\b/.test(t) ||
    /\breason\b/.test(t) ||
    /went (for|into|to) (the )?maintain/.test(t) ||
    /gone for (the )?maintain/.test(t) ||
    /sent for (the )?maintain/.test(t)
  ) {
    focus = 'why';
  } else if (/last maintenance|when was.*maint|previous maint|last service/.test(t)) {
    focus = 'last';
  } else if (/next|upcoming|due/.test(t)) focus = 'upcoming';
  else if (/status|condition|health/.test(t)) focus = 'status';
  else if (/breakdown|open issue|fault|problem/.test(t)) focus = 'open';

  const lines = [];
  if (focus === 'why') {
    lines.push(
      buildWhyMaintenanceReply({
        name,
        last,
        breakdown: open[0] || latestBr,
      }),
    );
  } else if (focus === 'last') {
    if (last) {
      const when =
        formatDate(last.act_maint_end_date || last.act_maint_st_date || last.act_sch_date || last.pl_sch_date) ||
        'an unknown date';
      const reasonBit = last.notes || last.maint_notes
        ? ` Reason: ${String(last.maint_notes || last.notes).trim()}.`
        : '';
      lines.push(
        `Hi, I'm ${name}. My last recorded maintenance was on ${when} (status ${last.status || 'n/a'}${
          last.maint_type_name ? `, ${last.maint_type_name}` : ''
        }).${reasonBit}`,
      );
    } else if (latestBr) {
      lines.push(
        buildWhyMaintenanceReply({ name, last: null, breakdown: latestBr }),
      );
    } else {
      lines.push(`Hi, I'm ${name}. I don't have a completed maintenance record yet.`);
    }
  } else if (focus === 'upcoming') {
    lines.push(
      upcoming
        ? `Hi, I'm ${name}. My next / open maintenance is scheduled around ${formatDate(upcoming)}.`
        : `Hi, I'm ${name}. I don't see an upcoming maintenance schedule right now.`,
    );
  } else if (focus === 'status') {
    lines.push(
      `Hi, I'm ${name}. Current status is ${asset.current_status || 'unknown'}${
        asset.location ? `, location ${asset.location}` : ''
      }.`,
    );
  } else if (focus === 'open') {
    if (open.length) {
      const latest = open[0];
      const reason = latest.reason_text || latest.description || latest.abr_id;
      lines.push(
        `Hi, I'm ${name}. I have ${open.length} open breakdown/report(s). Latest: ${reason} (${latest.status}).`,
      );
    } else {
      lines.push(`Hi, I'm ${name}. No open breakdown reports right now.`);
    }
  } else {
    const lastBit = last
      ? `Last maintenance: ${formatDate(last.act_maint_end_date || last.act_maint_st_date || last.pl_sch_date) || 'n/a'}${
          last.notes ? ` — ${String(last.notes).slice(0, 120)}` : ''
        }.`
      : 'No last maintenance on file.';
    const nextBit = upcoming
      ? `Next/open maintenance: ${formatDate(upcoming)}.`
      : 'No upcoming maintenance on file.';
    lines.push(
      `Hi, I'm ${name} (${asset.asset_id}). Status: ${asset.current_status || 'unknown'}. ${lastBit} ${nextBit}`,
    );
  }

  return {
    spoken_reply: lines.join(' '),
    focus,
    facts: {
      asset_id: asset.asset_id,
      asset_name: name,
      current_status: asset.current_status || null,
      last_maintenance: last
        ? {
            date: formatDate(
              last.act_maint_end_date || last.act_maint_st_date || last.act_sch_date || last.pl_sch_date,
            ),
            status: last.status || null,
            type: last.maint_type_name || null,
            reason: last.maint_notes || last.notes || null,
          }
        : null,
      breakdown_reason: (open[0] || latestBr)?.reason_text || null,
      upcoming_maintenance: formatDate(upcoming),
      open_breakdowns: open.length,
    },
  };
}

async function buildCmDraft({ transcript, assetId, orgId, userId, empIntId }) {
  const { query, matches } = assetId
    ? {
        query: assetId,
        matches: await searchAssetsByPhrase(assetId, { orgId, limit: 1 }).then(async (rows) => {
          if (rows.length) return rows;
          const db = getDb();
          const exact = await db.query(
            `SELECT a.asset_id, a.text AS asset_name, a.serial_number, a.asset_type_id,
                    a.current_status, a.branch_id, a.location, a.org_id,
                    at.text AS asset_type_name
               FROM "tblAssets" a
               LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
              WHERE a.asset_id = $1
              LIMIT 1`,
            [assetId],
          );
          return exact.rows;
        }),
      }
    : await resolveAssetsFromTranscript(transcript, { orgId });

  if (!matches.length) {
    return {
      needs_asset_choice: true,
      asset_query: query,
      candidates: [],
      message: `I couldn't match an asset from "${query || transcript}". Please name the asset more clearly.`,
    };
  }

  if (!assetId && matches.length > 1) {
    return {
      needs_asset_choice: true,
      asset_query: query,
      candidates: matches.map((m) => ({
        asset_id: m.asset_id,
        asset_name: m.asset_name,
        serial_number: m.serial_number,
        asset_type_name: m.asset_type_name,
      })),
      message: `I found ${matches.length} assets matching "${query}". Please choose one.`,
    };
  }

  const asset = matches[0];
  const codes = await listReasonCodes(asset.asset_type_id, orgId || asset.org_id);
  const orgCodes = codes.length ? codes : await listOrgReasonCodes(orgId || asset.org_id);
  if (!orgCodes.length) {
    return {
      needs_asset_choice: false,
      error: 'No breakdown reason codes configured for this asset type. Add reason codes first.',
      asset,
    };
  }

  const baseDraft = {
    asset_id: asset.asset_id,
    asset_name: asset.asset_name,
    asset_type_id: asset.asset_type_id,
    reported_by: empIntId || userId,
    org_id: orgId || asset.org_id,
    decision_code: 'BF02',
    source: 'voice_assistant',
    reason_codes: codes,
  };

  const spokenReason = extractUserBreakdownReason(transcript, asset);
  if (!spokenReason) {
    return {
      needs_asset_choice: false,
      needs_reason: true,
      draft: { ...baseDraft, step: 'reason', awaiting_reason: true },
      reply: askReasonReply(asset, codes),
      choices: reasonChoices(codes),
      choice_prompt: 'Reason',
    };
  }

  const applied = await applyCmReason(baseDraft, { message: spokenReason });
  if (applied.error) {
    return { needs_asset_choice: false, error: applied.error, asset };
  }
  return {
    needs_asset_choice: false,
    ...applied,
  };
}

async function confirmCmCreate(draft, { userId, empIntId, orgId }) {
  if (!draft?.asset_id || !draft?.atbrrc_id || !draft?.user_reason) {
    throw new Error('Breakdown reason is required from the user before creating maintenance');
  }
  const reported_by = draft.reported_by || empIntId || userId;
  if (!reported_by) throw new Error('reported_by is required');

  const sourceTag =
    draft.source === 'rio_ai_assistant' ? 'RIO AI' : draft.source === 'voice_assistant' ? 'Voice' : 'Voice';
  const userReason = String(draft.user_reason || draft.description || '').trim();
  const descParts = [`[${sourceTag}] ${userReason}`];

  // BF02 creates a breakdown maintenance workflow → shows on Maintenance Approval
  const decisionCode = draft.decision_code || 'BF02';
  const result = await reportbreakdownModel.createBreakdownReport({
    asset_id: draft.asset_id,
    atbrrc_id: draft.atbrrc_id,
    reported_by,
    description: descParts.join(' | ').slice(0, 1500),
    decision_code: decisionCode,
    org_id: draft.org_id || orgId,
  });

  const abrId =
    result?.breakdown?.abr_id ||
    result?.abr_id ||
    result?.data?.abr_id ||
    result?.data?.breakdown?.abr_id ||
    null;
  const wfamshId =
    result?.maintenance?.wfamsh_id ||
    result?.data?.maintenance?.wfamsh_id ||
    null;

  return {
    success: true,
    abr_id: abrId,
    wfamsh_id: wfamshId,
    data: result,
    spoken_reply: abrId
      ? `Corrective maintenance ${abrId} created for ${draft.asset_name || draft.asset_id}${
          wfamshId ? ` and sent to Maintenance Approval (${wfamshId})` : ''
        }. Reason: ${userReason}.`
      : `Corrective maintenance created for ${draft.asset_name || draft.asset_id}.`,
  };
}

async function handleAsk({ transcript, assetId, orgId }) {
  let asset = null;
  if (assetId) {
    const rows = await searchAssetsByPhrase(assetId, { orgId, limit: 1 });
    asset = rows[0] || null;
    if (!asset) {
      const db = getDb();
      const exact = await db.query(
        `SELECT a.asset_id, a.text AS asset_name, a.serial_number, a.asset_type_id,
                a.current_status, a.branch_id, a.location, a.org_id,
                at.text AS asset_type_name
           FROM "tblAssets" a
           LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
          WHERE a.asset_id = $1 LIMIT 1`,
        [assetId],
      );
      asset = exact.rows[0] || null;
    }
  } else {
    const resolved = await resolveAssetsFromTranscript(transcript, { orgId });
    if (resolved.matches.length > 1) {
      return {
        needs_asset_choice: true,
        asset_query: resolved.query,
        candidates: resolved.matches.map((m) => ({
          asset_id: m.asset_id,
          asset_name: m.asset_name,
          serial_number: m.serial_number,
          asset_type_name: m.asset_type_name,
        })),
        spoken_reply: `I found several assets for "${resolved.query}". Which one should I answer as?`,
      };
    }
    asset = resolved.matches[0] || null;
    if (!asset) {
      return {
        needs_asset_choice: false,
        spoken_reply: `I couldn't find that asset. Try including the machine name, for example "Furnace last maintenance".`,
      };
    }
  }

  const answer = await answerAsAsset({ asset, transcript });
  return { needs_asset_choice: false, asset, ...answer };
}

module.exports = {
  detectIntent,
  extractAssetQuery,
  extractAssetQueries,
  resolveAssetsFromTranscript,
  buildCmDraft,
  applyCmReason,
  confirmCmCreate,
  handleAsk,
  searchAssetsByPhrase,
};
