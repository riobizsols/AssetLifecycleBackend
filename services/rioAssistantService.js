/**
 * RIO AI Assistant — tenant-scoped chatbot for clearing day-to-day EAM problems.
 * Rule/tool based (no LLM required). Reuses voice assistant for asset Q&A + CM.
 */
const { getDbFromContext } = require('../utils/dbContext');
const voice = require('./voiceAssistantService');
const sparePartManagementModel = require('../models/sparePartManagementModel');
const productionModel = require('../models/productionModel');
const spareRestockService = require('./spareRestockService');
const assistantLanguage = require('./assistantLanguage');
const catalog = require('./rioModuleCatalog');
const rioAssetGlance = require('./rioAssetGlanceService');
const rioDeptAssign = require('./rioDeptAssignService');
const rioEmpAssign = require('./rioEmpAssignService');

function getDb() {
  return getDbFromContext();
}

function normalizeText(value) {
  return catalog.normalize(value);
}

/** @deprecated legacy alias — full catalog is in rioModuleCatalog */
const NAV_GUIDES = catalog.MODULES.map((m) => ({
  id: m.id,
  title: m.title,
  path: m.path,
  how: m.how,
  keys: null,
}));

/** Corrective maintenance via chatbot — enabled; confirm step required. */
const CM_ENABLED = true;

const QUICK_SUGGESTIONS = [
  'Total assets by organisation, branch and department',
  'What are the decommissioned assets?',
  'How many assets has Gokul Raj been assigned?',
  'List unassigned assets',
  'Assign an asset to a department',
  'Assign an asset to an employee',
  'What needs my attention?',
];

function cmDraftReply(drafted, source = 'rio_ai_assistant') {
  if (drafted.error) {
    return { intent: 'create_cm', reply: drafted.error, suggestions: QUICK_SUGGESTIONS };
  }
  if (drafted.needs_asset_choice) {
    return {
      intent: 'create_cm',
      reply: drafted.message,
      needs_asset_choice: true,
      candidates: drafted.candidates || [],
      pending_intent: 'create_cm',
      draft: { description: drafted.request_text || '', source },
      suggestions: (drafted.candidates || []).slice(0, 3).map((c) => c.asset_name || c.asset_id),
    };
  }
  const draft = { ...(drafted.draft || {}), source };
  if (drafted.needs_reason || draft.awaiting_reason || !draft.user_reason) {
    return {
      intent: 'create_cm',
      reply: drafted.reply || drafted.message || 'What is the reason for the breakdown?',
      needs_reason: true,
      choices: drafted.choices || [],
      choice_prompt: drafted.choice_prompt || 'Reason',
      pending_intent: 'create_cm',
      draft: { ...draft, step: draft.step || 'reason', awaiting_reason: true },
      suggestions: ['Cancel'],
      links: draft.asset_id
        ? [
            {
              label: `Open ${draft.asset_name || draft.asset_id}`,
              path: `/assets?glanceAssetId=${encodeURIComponent(draft.asset_id)}`,
            },
          ]
        : [],
    };
  }
  return {
    intent: 'create_cm',
    reply: drafted.confirm_prompt || drafted.reply,
    needs_confirm: true,
    draft,
    confirm_prompt: drafted.confirm_prompt || drafted.reply,
    suggestions: ['Confirm create', 'Cancel'],
    links: draft.asset_id
      ? [
          {
            label: `Open ${draft.asset_name || draft.asset_id}`,
            path: `/assets?glanceAssetId=${encodeURIComponent(draft.asset_id)}`,
          },
        ]
      : [],
  };
}

function cmDisabledReply() {
  return {
    intent: 'create_cm',
    reply:
      'Corrective maintenance from chat is turned off for now. You can still ask about an asset (try the mic), or use Report Breakdown in the menu.',
    suggestions: QUICK_SUGGESTIONS,
    links: [{ label: 'Report breakdown', path: '/report-breakdown' }],
  };
}

function matchNavGuide(text) {
  const hits = catalog.findModules(text, { limit: 5, minScore: 36 });
  if (!hits.length) return null;
  const best = catalog.toNavGuide(hits[0]);
  best.alternates = hits.slice(1).map((h) => catalog.toNavGuide(h));
  return best;
}

/** Parse low-stock / quantity questions: "spares less than 20", "minimum spare qty 10" */
function detectSpareStockQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;
  const aboutSpares = /\b(spare|spares|stock|on hand|onhand|inventory|quantity|qty)\b/.test(t);
  if (!aboutSpares) return null;

  // Avoid treating pure "open spare report" as a stock query
  if (/\b(report|screen|page|menu)\b/.test(t) && !/\b(less|below|under|minimum|min|low|few|than)\b/.test(t)) {
    return null;
  }

  let threshold = null;
  let op = 'lt';

  const mThan = t.match(
    /\b(less than|below|under|fewer than|<|<=|at most|maximum|max)\s*(\d+)\b/,
  );
  const mMin = t.match(/\b(minimum|min|at least|more than|greater than|above|>|>=)\s*(\d+)\b/);
  const mLow = t.match(/\b(low stock|running low|shortage|out of stock|minimum spare|min spare)\b/);
  const mQty = t.match(/\b(quantity|qty|stock|on hand)\b[^0-9]{0,20}(\d+)/);
  const mNumSpare = t.match(/\b(\d+)\b[^a-z]{0,12}\b(spare|spares|qty|quantity|stock)\b/);
  const mSpareNum = t.match(/\b(spare|spares|stock)\b[^0-9]{0,20}(\d+)/);

  if (mThan) {
    threshold = parseInt(mThan[2], 10);
    op = /<=|at most|maximum|max/.test(mThan[1]) ? 'lte' : 'lt';
  } else if (mMin && /\b(more than|greater than|above|>|>=|at least)\b/.test(mMin[1])) {
    threshold = parseInt(mMin[2], 10);
    op = />=|at least/.test(mMin[1]) ? 'gte' : 'gt';
  } else if (mMin && /\b(minimum|min)\b/.test(mMin[1])) {
    // "minimum spare ... 20" / "spares with minimum quantity of 20" → treat as below threshold
    threshold = parseInt(mMin[2], 10);
    op = 'lt';
  } else if (mQty) {
    threshold = parseInt(mQty[2], 10);
    op = 'lt';
  } else if (mSpareNum) {
    threshold = parseInt(mSpareNum[2], 10);
    op = 'lt';
  } else if (mNumSpare) {
    threshold = parseInt(mNumSpare[1], 10);
    op = 'lt';
  } else if (mLow) {
    threshold = 10;
    op = 'lte';
  }

  if (threshold == null || !Number.isFinite(threshold)) return null;
  return { intent: 'spare_stock', confidence: 0.9, threshold, op };
}

/**
 * Spare ↔ asset-type mapping questions from Asset Type Mapping.
 * e.g. "which asset is mapped with carbide Insert CNMG"
 */
function detectSpareAssetMapQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;

  const mappingHint =
    /\b(mapped|mapping|map with|map to|linked|link with|link to|assigned to|belongs to|used on|used for)\b/.test(
      t,
    );
  const whichAssetForSpare =
    /\b(which|what|show|list|tell)\b/.test(t) &&
    /\b(asset|assets|machine|machines|equipment|asset type)\b/.test(t) &&
    (/\b(spare|spares|part|parts|category|insert|coil|filter|spc\d+)\b/i.test(t) || mappingHint);
  const whichSpareForAsset =
    /\b(which|what|show|list)\b/.test(t) &&
    /\b(spare|spares|part|parts|category)\b/.test(t) &&
    (/\b(asset|machine|type|mapped)\b/.test(t) || mappingHint);

  if (!mappingHint && !whichAssetForSpare && !whichSpareForAsset) return null;

  // Pure screen navigation stays navigate
  if (/\b(where is|open|go to|screen|page|menu)\b/.test(t) && /\b(mapping|map)\b/.test(t)) {
    return null;
  }

  return { intent: 'spare_asset_map', confidence: 0.92 };
}

function extractSpareMapPhrase(message) {
  const raw = String(message || '').trim();
  const patterns = [
    /mapped\s+with\s+(.+)$/i,
    /mapped\s+to\s+(.+)$/i,
    /mapping\s+(?:for|of)\s+(.+)$/i,
    /(?:assets?|machines?)\s+(?:are\s+)?(?:mapped\s+)?(?:with|to|for)\s+(.+)$/i,
    /(?:spare|part|category)\s+(?:mapped\s+)?(?:to|with|for)\s+(.+)$/i,
    /(?:for|of)\s+(?:spare\s+)?(?:part\s+)?(.+)$/i,
  ];
  for (const re of patterns) {
    const hit = raw.match(re);
    if (hit && hit[1]) {
      return hit[1]
        .replace(/[?!.]+$/g, '')
        .replace(/^(the|a|an)\s+/i, '')
        .trim();
    }
  }
  return raw
    .replace(
      /\b(can u say|can you say|please|tell me|which|what|asset|assets|machine|machines|is|are|mapped|mapping|with|to|for|the|a|an|spare|part|parts|category)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

async function lookupSpareAssetMappings({ orgId, phrase }) {
  const db = getDb();
  const q = String(phrase || '').trim();
  if (!q) return { direction: 'none', query: q, mappings: [], assets: [] };

  const spcExact = /^SPC\d+$/i.test(q) ? q.toUpperCase() : null;
  const atExact = /^AT\d+$/i.test(q) ? q.toUpperCase() : null;

  // Prefer spare → asset type (user asked "mapped with <spare>")
  const spareParams = [orgId];
  let spareWhere = `m.org_id = $1 AND COALESCE(m.int_status, 1) = 1`;
  if (spcExact) {
    spareParams.push(spcExact);
    spareWhere += ` AND m.spc_id = $${spareParams.length}`;
  } else {
    spareParams.push(`%${q}%`);
    spareWhere += ` AND (c.text ILIKE $${spareParams.length} OR m.spc_id ILIKE $${spareParams.length})`;
  }

  const { rows: spareMaps } = await db.query(
    `
    SELECT
      m.spcatm_id,
      m.spc_id AS part_code,
      COALESCE(c.text, m.spc_id) AS spare_name,
      m.asset_type_id,
      COALESCE(at.text, m.asset_type_id) AS asset_type_name
    FROM "tblSPCatATMap" m
    LEFT JOIN "tblSPCategory" c ON c.spc_id = m.spc_id AND c.org_id = m.org_id
    LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = m.asset_type_id
    WHERE ${spareWhere}
    ORDER BY c.text ASC NULLS LAST, at.text ASC NULLS LAST
    LIMIT 20
    `,
    spareParams,
  );

  if (spareMaps.length) {
    const typeIds = [...new Set(spareMaps.map((r) => r.asset_type_id).filter(Boolean))];
    let assets = [];
    if (typeIds.length) {
      const { rows: assetRows } = await db.query(
        `
        SELECT a.asset_id, a.text AS asset_name, a.serial_number, a.current_status, a.asset_type_id,
               at.text AS asset_type_name
          FROM "tblAssets" a
          LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
         WHERE a.org_id = $1
           AND a.asset_type_id = ANY($2::text[])
           AND UPPER(COALESCE(a.current_status, '')) NOT IN ('SCRAPPED', 'DISPOSED', 'INACTIVE')
         ORDER BY at.text ASC, a.text ASC
         LIMIT 40
        `,
        [orgId, typeIds],
      );
      assets = assetRows;
    }
    return {
      direction: 'spare_to_asset',
      query: q,
      mappings: spareMaps,
      assets,
    };
  }

  // Reverse: asset type / asset name → spares
  const typeParams = [orgId];
  let typeWhere = `m.org_id = $1 AND COALESCE(m.int_status, 1) = 1`;
  if (atExact) {
    typeParams.push(atExact);
    typeWhere += ` AND m.asset_type_id = $${typeParams.length}`;
  } else {
    typeParams.push(`%${q}%`);
    typeWhere += ` AND (
      at.text ILIKE $${typeParams.length}
      OR m.asset_type_id ILIKE $${typeParams.length}
      OR EXISTS (
        SELECT 1 FROM "tblAssets" a
         WHERE a.org_id = m.org_id
           AND a.asset_type_id = m.asset_type_id
           AND (a.text ILIKE $${typeParams.length} OR a.asset_id ILIKE $${typeParams.length})
      )
    )`;
  }

  const { rows: typeMaps } = await db.query(
    `
    SELECT
      m.spcatm_id,
      m.spc_id AS part_code,
      COALESCE(c.text, m.spc_id) AS spare_name,
      m.asset_type_id,
      COALESCE(at.text, m.asset_type_id) AS asset_type_name
    FROM "tblSPCatATMap" m
    LEFT JOIN "tblSPCategory" c ON c.spc_id = m.spc_id AND c.org_id = m.org_id
    LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = m.asset_type_id
    WHERE ${typeWhere}
    ORDER BY at.text ASC NULLS LAST, c.text ASC NULLS LAST
    LIMIT 30
    `,
    typeParams,
  );

  return {
    direction: typeMaps.length ? 'asset_to_spare' : 'none',
    query: q,
    mappings: typeMaps,
    assets: [],
  };
}

async function spareAssetMapReply(message, ctx) {
  const phrase = extractSpareMapPhrase(message);
  const data = await lookupSpareAssetMappings({ orgId: ctx.orgId, phrase });

  if (!data.mappings.length) {
    return {
      reply: `No Asset Type Mapping found for "**${phrase || message}**". Check Spare Part Category → Asset Type Mapping.`,
      facts: data,
      links: [
        { label: 'Spare Part Category Config', path: '/master-data/spare-parts-configuration' },
      ],
      suggestions: [
        'Which spares need restock?',
        'Ask Furnace last maintenance',
        'What needs my attention?',
      ],
    };
  }

  if (data.direction === 'spare_to_asset') {
    const spareName = data.mappings[0].spare_name;
    const partCode = data.mappings[0].part_code;
    const types = [...new Set(data.mappings.map((m) => `${m.asset_type_name} (${m.asset_type_id})`))];
    const lines = [
      `**${spareName}** (${partCode}) is mapped to asset type${types.length > 1 ? 's' : ''}:`,
      ...types.map((t, i) => `${i + 1}. **${t}**`),
    ];
    if (data.assets.length) {
      lines.push('', 'Assets of that type:');
      data.assets.slice(0, 12).forEach((a, i) => {
        lines.push(
          `${i + 1}. **${a.asset_id}** — ${a.asset_name}` +
            (a.serial_number ? ` · ${a.serial_number}` : '') +
            (a.current_status ? ` · ${a.current_status}` : ''),
        );
      });
      if (data.assets.length > 12) lines.push(`…and ${data.assets.length - 12} more.`);
    } else {
      lines.push('', 'No active assets found for that asset type yet.');
    }
    return {
      reply: lines.join('\n'),
      facts: data,
      links: [
        { label: 'Asset Type Mapping', path: '/master-data/spare-parts-configuration' },
        ...data.assets.slice(0, 3).map((a) => ({
          label: `Open ${a.asset_name || a.asset_id}`,
          path: `/assets?glanceAssetId=${encodeURIComponent(a.asset_id)}`,
        })),
      ],
      suggestions: [
        'Which spares need restock?',
        'Ask Furnace last maintenance',
        'Spare parts less than 20',
      ],
    };
  }

  // asset → spares
  const typeName = data.mappings[0].asset_type_name;
  const lines = [
    `Spares mapped to **${typeName}** (${data.mappings[0].asset_type_id}):`,
    '',
  ];
  data.mappings.forEach((m, i) => {
    lines.push(`${i + 1}. **${m.part_code}** — ${m.spare_name}`);
  });
  return {
    reply: lines.join('\n'),
    facts: data,
    links: [
      { label: 'Asset Type Mapping', path: '/master-data/spare-parts-configuration' },
    ],
    suggestions: QUICK_SUGGESTIONS,
  };
}

/** Calendar day in Asia/Kolkata (matches production / cron timezone). */
function kolkataDateISO(offsetDays = 0) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // en-CA → YYYY-MM-DD
  const parts = fmt.formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  const utc = Date.UTC(y, m - 1, d + offsetDays);
  const dt = new Date(utc);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Parse a calendar day for assistant questions. Returns null when no day is mentioned. */
function parseAssistantDay(message, { allowDefault = false, defaultOffsetDays = -1 } = {}) {
  const raw = String(message || '');
  const t = normalizeText(raw);
  if (/\byesterday\b/.test(t) || /\bநேற்று\b/.test(raw)) {
    return { date: kolkataDateISO(-1), label: 'yesterday' };
  }
  if (/\btoday\b/.test(t) || /\bஇன்று\b/.test(raw)) {
    return { date: kolkataDateISO(0), label: 'today' };
  }
  const iso = raw.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return { date: iso[1], label: iso[1] };
  const dmy = raw.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2})\b/);
  if (dmy) {
    const pad = (n) => String(n).padStart(2, '0');
    const date = `${dmy[3]}-${pad(dmy[2])}-${pad(dmy[1])}`;
    return { date, label: date };
  }
  // 19 Dec 2026 / Dec 19 2026 / 19 December 2026
  const mon = raw.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(20\d{2})\b/i);
  if (mon) {
    const months = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
    const m = months[mon[2].slice(0, 3).toLowerCase()];
    const pad = (n) => String(n).padStart(2, '0');
    const date = `${mon[3]}-${pad(m)}-${pad(mon[1])}`;
    return { date, label: date };
  }
  const monFirst = raw.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(20\d{2})\b/i);
  if (monFirst) {
    const months = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
    const m = months[monFirst[1].slice(0, 3).toLowerCase()];
    const pad = (n) => String(n).padStart(2, '0');
    const date = `${monFirst[3]}-${pad(m)}-${pad(monFirst[2])}`;
    return { date, label: date };
  }
  if (allowDefault) {
    return { date: kolkataDateISO(defaultOffsetDays), label: defaultOffsetDays === 0 ? 'today' : 'yesterday' };
  }
  return null;
}
/** Parse relative / absolute day for production questions. */
function parseProductionDay(message) {
  const t = normalizeText(message);
  if (/\byesterday\b/.test(t) || /\bநேற்று\b/.test(String(message || ''))) {
    return { date: kolkataDateISO(-1), label: 'yesterday' };
  }
  if (/\btoday\b/.test(t) || /\binபு\b/.test(String(message || ''))) {
    return { date: kolkataDateISO(0), label: 'today' };
  }
  const m = String(message || '').match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (m) return { date: m[1], label: m[1] };
  const dmy = String(message || '').match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2})\b/);
  if (dmy) {
    const pad = (n) => String(n).padStart(2, '0');
    return {
      date: `${dmy[3]}-${pad(dmy[2])}-${pad(dmy[1])}`,
      label: `${dmy[3]}-${pad(dmy[2])}-${pad(dmy[1])}`,
    };
  }
  // default yesterday for "low production" without day
  return { date: kolkataDateISO(-1), label: 'yesterday' };
}

/**
 * Low / shortfall production questions from Production Data Entry.
 * e.g. "which asset showed low production yesterday"
 * Must include a low/shortfall signal — not "which production is under maintenance".
 */
function detectLowProductionQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;

  if (/\b(report|screen|page|menu|open|go to|where is)\b/.test(t) && /\b(production|dashboard)\b/.test(t)) {
    return null;
  }

  // Maintenance / downtime on production assets is a different intent
  if (
    /\b(maint|maintenance|maintainence|under repair|breakdown|repairing|in maintenance)\b/.test(t)
  ) {
    return null;
  }

  const aboutProd =
    /\b(production|output|produced|actual prod|target|oee|throughput|yield)\b/.test(t);
  const lowAsk =
    /\b(low|lowest|poor|short|shortfall|below target|under target|less than target|missed|weak|drop)\b/.test(
      t,
    );

  // Require an explicit low/shortfall word (do NOT match bare "which production…")
  if (!(aboutProd && lowAsk)) {
    return null;
  }

  const day = parseProductionDay(message);
  return { intent: 'low_production', confidence: 0.93, ...day };
}

/**
 * Which production assets are currently under maintenance on the shop floor
 * (live downtime / asset status / CBM alert) — not every open AMS/BR ticket.
 * e.g. "which production is under maintainence"
 */
function detectProductionMaintenanceQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;

  if (/\b(report|screen|page|menu|open|go to|where is|how do i)\b/.test(t) && /\b(maintenance|approval)\b/.test(t)) {
    return null;
  }

  // Dated / completed maintenance list questions belong to maintenance_done_list.
  if (/\b(done|completed|complete|finished|initiated|action[- ]?pending)\b/.test(t)) return null;
  if (parseAssistantDay(message, { allowDefault: false }) &&
      /\b(list|lists|listing|count|how many|show|display)\b/.test(t)) {
    return null;
  }

  const aboutProd =
    /\b(production|prod line|shop floor|plant|line machine|machines?)\b/.test(t) ||
    (/\b(which|what|any)\b/.test(t) && /\b(under|in|on)\s+(maint|maintenance|repair)\b/.test(t));
  const underMaint =
    /\b(under maint|under maintenance|under maintainence|in maint|in maintenance|on maintenance|being repaired|under repair|open breakdown)\b/.test(
      t,
    );

  // "which production is under maintenance" / "production machines in maintenance"
  const prodAndMaint =
    /\b(production|prod)\b/.test(t) &&
    /\b(maint|maintenance|maintainence|repair|breakdown)\b/.test(t);

  if (!((aboutProd && underMaint) || prodAndMaint)) return null;

  // Pure "create maintenance for X" stays CM
  if (/\b(create|raise|schedule|log)\b/.test(t) && /\b(breakdown|corrective|maintenance)\b/.test(t)) {
    return null;
  }

  return { intent: 'production_maintenance', confidence: 0.94 };
}

async function getProductionUnderMaintenance({ orgId }) {
  const db = getDb();
  let machines = [];
  try {
    machines = await productionModel.listProductionLineMachines(orgId);
  } catch (_) {
    machines = [];
  }
  if (!machines.length) {
    const { rows } = await db.query(
      `
      SELECT a.asset_id, a.text AS asset_name, a.serial_number, a.current_status
        FROM "tblAssets" a
       WHERE a.org_id = $1
         AND UPPER(COALESCE(a.current_status, '')) NOT IN ('SCRAPPED', 'INACTIVE', 'DISPOSED')
       ORDER BY a.text ASC
       LIMIT 100
      `,
      [orgId],
    );
    machines = rows;
  }

  const assetIds = machines.map((m) => m.asset_id).filter(Boolean);
  if (!assetIds.length) {
    return { total_machines: 0, under_maintenance: [], rows: [] };
  }

  // Align with Production Dashboard: only live downtime / Under Maintenance / CBM alert.
  // Open AMS (AP/SCH) or open BR alone still show as RUNNING on the floor.
  const [statusRows, downRows, cbmRows] = await Promise.all([
    db.query(
      `
      SELECT a.asset_id, a.current_status
        FROM "tblAssets" a
       WHERE a.org_id = $1
         AND a.asset_id = ANY($2::text[])
      `,
      [orgId, assetIds],
    ),
    db.query(
      `
      SELECT DISTINCT ON (m.asset_id)
             m.asset_id, m.break_start, m.reason, m.machaval_id, m.source_ref
        FROM "tblMachAvail" m
       WHERE m.org_id = $1
         AND m.asset_id = ANY($2::text[])
         AND m.break_end IS NULL
       ORDER BY m.asset_id, m.break_start DESC
      `,
      [orgId, assetIds],
    ),
    db.query(
      `
      SELECT DISTINCT ON (c.asset_id)
             c.asset_id, c.cbm_id, c.last_value, c.operator, c.value1, c.value2,
             c.condition, ct.tag_full_path
        FROM "tblCbm" c
        LEFT JOIN "tblCompTags" ct ON ct.ct_id = c.ct_id
       WHERE c.asset_id = ANY($1::text[])
         AND COALESCE(c.int_status, 1) = 1
         AND c.is_met IS TRUE
       ORDER BY c.asset_id, c.last_triggered_on DESC NULLS LAST, c.last_evaluated_on DESC NULLS LAST
      `,
      [assetIds],
    ).catch(() => ({ rows: [] })),
  ]);

  const statusByAsset = new Map(statusRows.rows.map((r) => [r.asset_id, r.current_status]));
  const downByAsset = new Map(downRows.rows.map((r) => [r.asset_id, r]));
  const cbmByAsset = new Map(cbmRows.rows.map((r) => [r.asset_id, r]));

  const under = [];
  for (const m of machines) {
    const reasons = [];
    const status = statusByAsset.get(m.asset_id) || m.current_status || null;
    const dt = downByAsset.get(m.asset_id);
    const cbm = cbmByAsset.get(m.asset_id);

    if (dt) {
      reasons.push(dt.reason ? `Open downtime: ${dt.reason}` : 'Open downtime');
    }
    if (status && String(status).toLowerCase() === 'under maintenance') {
      reasons.push('Asset status: Under Maintenance');
    }
    if (cbm) {
      const tag = cbm.tag_full_path || cbm.cbm_id || 'CBM';
      const val = cbm.last_value != null ? ` = ${cbm.last_value}` : '';
      reasons.push(`CBM alert: ${tag}${val}`);
    }

    if (!reasons.length) continue;
    under.push({
      ...m,
      asset_name: m.asset_name || m.text,
      current_status: status,
      reasons,
      machaval_id: dt?.machaval_id || null,
      cbm_id: cbm?.cbm_id || null,
    });
  }

  under.sort((a, b) => String(a.asset_name || '').localeCompare(String(b.asset_name || '')));

  return {
    total_machines: assetIds.length,
    under_maintenance: under,
    rows: under,
  };
}

async function productionMaintenanceReply(ctx) {
  const data = await getProductionUnderMaintenance({ orgId: ctx.orgId });
  if (!data.total_machines) {
    return {
      reply:
        'No production-line machines are configured. Assign assets under Production → Lines.',
      facts: data,
      links: [{ label: 'Production Lines', path: '/production/lines' }],
      suggestions: QUICK_SUGGESTIONS,
    };
  }
  if (!data.under_maintenance.length) {
    return {
      reply: `None of the **${data.total_machines}** production machines are under maintenance right now (no open downtime or CBM alert).`,
      facts: data,
      links: [
        { label: 'Production Dashboard', path: '/production/dashboard' },
        { label: 'Machine Availability', path: '/production/machine-availability' },
      ],
      suggestions: [
        'Are all production machines running?',
        'Which asset showed low production yesterday?',
        'What needs my attention?',
      ],
    };
  }

  const lines = [
    `**${data.under_maintenance.length}** of **${data.total_machines}** production machine(s) under maintenance right now:`,
    '',
  ];
  data.under_maintenance.slice(0, 15).forEach((m, i) => {
    lines.push(
      `${i + 1}. **${m.asset_id}** — ${m.asset_name || m.text}` +
        (m.serial_number ? ` · ${m.serial_number}` : '') +
        `: ${(m.reasons || []).join('; ')}`,
    );
  });
  if (data.under_maintenance.length > 15) {
    lines.push(`…and ${data.under_maintenance.length - 15} more.`);
  }

  return {
    reply: lines.join('\n'),
    facts: {
      total_machines: data.total_machines,
      count: data.under_maintenance.length,
      rows: data.under_maintenance.slice(0, 20).map((m) => ({
        asset_id: m.asset_id,
        asset_name: m.asset_name || m.text,
        reasons: m.reasons,
        machaval_id: m.machaval_id || null,
        cbm_id: m.cbm_id || null,
      })),
    },
    links: [
      { label: 'Production Dashboard', path: '/production/dashboard' },
      { label: 'Machine Availability', path: '/production/machine-availability' },
      ...data.under_maintenance.slice(0, 3).map((m) => ({
        label: `Open ${m.asset_name || m.asset_id}`,
        path: `/assets?glanceAssetId=${encodeURIComponent(m.asset_id)}`,
      })),
    ],
    suggestions: [
      'Are all production machines running?',
      'What needs my attention?',
      'Which asset showed low production yesterday?',
    ],
  };
}

async function getLowProductionGlance({ orgId, date }) {
  const db = getDb();
  const day = toISODateOnly(date) || String(date || '').slice(0, 10);

  const { rows } = await db.query(
    `
    SELECT
      p.pd_id,
      p.asset_id,
      a.text AS asset_name,
      a.serial_number,
      p.prod_date::date AS prod_date,
      p.shift_id,
      s.shift_name,
      COALESCE(p.target_prod, 0)::float AS target_prod,
      COALESCE(p.actual_prod, 0)::float AS actual_prod,
      COALESCE(p.defective_prod, 0)::float AS defective_prod,
      CASE
        WHEN COALESCE(p.target_prod, 0) > 0
          THEN ROUND((COALESCE(p.actual_prod, 0) / p.target_prod) * 100.0, 1)
        ELSE NULL
      END AS achievement_pct,
      GREATEST(COALESCE(p.target_prod, 0) - COALESCE(p.actual_prod, 0), 0)::float AS shortfall
    FROM "tblProductionData" p
    JOIN "tblAssets" a ON a.asset_id = p.asset_id
    LEFT JOIN "tblShifts" s ON s.shift_id = p.shift_id
    WHERE p.org_id = $1
      AND p.prod_date = $2::date
    ORDER BY
      CASE WHEN COALESCE(p.target_prod, 0) > 0
        THEN COALESCE(p.actual_prod, 0) / p.target_prod
        ELSE 0
      END ASC,
      (COALESCE(p.target_prod, 0) - COALESCE(p.actual_prod, 0)) DESC
    `,
    [orgId, day],
  );

  const low = rows.filter(
    (r) =>
      Number(r.shortfall) > 0 ||
      (r.achievement_pct != null && Number(r.achievement_pct) < 95),
  );

  return {
    date: day,
    rows,
    low_rows: low.length ? low : rows.filter((r) => Number(r.actual_prod) >= 0).slice(0, 5),
    has_shortfall: low.length > 0,
  };
}

function toISODateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  }
  const s = String(value);
  const m = s.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

async function findLatestProductionDate(orgId) {
  const db = getDb();
  const { rows } = await db.query(
    `
    SELECT to_char(p.prod_date::date, 'YYYY-MM-DD') AS prod_date
      FROM "tblProductionData" p
     WHERE p.org_id = $1
     ORDER BY p.prod_date DESC
     LIMIT 1
    `,
    [orgId],
  );
  return toISODateOnly(rows[0]?.prod_date);
}

async function lowProductionReply(message, ctx) {
  const parsed = detectLowProductionQuery(message) || parseProductionDay(message);
  let day = parsed.date;
  let label = parsed.label || day;
  let glance = await getLowProductionGlance({ orgId: ctx.orgId, date: day });
  let fallbackNote = null;

  if (!glance.rows.length) {
    const latest = await findLatestProductionDate(ctx.orgId);
    if (latest && latest !== day) {
      fallbackNote = `No production entries for **${label}** (${day}). Showing latest available day **${latest}** instead.`;
      day = latest;
      label = latest;
      glance = await getLowProductionGlance({ orgId: ctx.orgId, date: day });
    }
  }

  if (!glance.rows.length) {
    return {
      reply:
        `No production data found for **${label}**. Enter counts under Production → Data Entry, then ask again.`,
      facts: { date: day, label, rows: [] },
      links: [
        { label: 'Production Data Entry', path: '/production/data-entry' },
        { label: 'Production Dashboard', path: '/production/dashboard' },
      ],
      suggestions: [
        'Are all production machines running?',
        'What needs my attention?',
        'Ask Furnace last maintenance',
      ],
    };
  }

  const lowRows = glance.has_shortfall
    ? glance.low_rows
    : [...glance.rows].sort(
        (a, b) => Number(a.achievement_pct ?? 999) - Number(b.achievement_pct ?? 999),
      );

  const worst = lowRows[0];
  const lines = [];
  if (fallbackNote) lines.push(fallbackNote, '');

  if (glance.has_shortfall) {
    lines.push(
      `Low production on **${label}** (${day}) — **${lowRows.length}** asset(s) below target:`,
      '',
    );
  } else {
    lines.push(
      `All entries met target on **${label}** (${day}). Lowest achievement:`,
      '',
    );
  }

  lowRows.slice(0, 10).forEach((r, i) => {
    const pct =
      r.achievement_pct != null ? `${r.achievement_pct}%` : 'n/a';
    lines.push(
      `${i + 1}. **${r.asset_id}** — ${r.asset_name}: actual **${r.actual_prod}** / target **${r.target_prod}**` +
        ` (${pct}` +
        (Number(r.shortfall) > 0 ? `, shortfall ${r.shortfall}` : '') +
        ')' +
        (r.shift_name ? ` · ${r.shift_name}` : ''),
    );
  });

  if (worst) {
    lines.push(
      '',
      `Lowest: **${worst.asset_name}** (${worst.asset_id}) at **${worst.achievement_pct ?? 'n/a'}%** of target.`,
    );
  }

  return {
    reply: lines.join('\n'),
    facts: {
      date: day,
      label,
      fallback: Boolean(fallbackNote),
      worst: worst
        ? {
            asset_id: worst.asset_id,
            asset_name: worst.asset_name,
            actual_prod: worst.actual_prod,
            target_prod: worst.target_prod,
            achievement_pct: worst.achievement_pct,
            shortfall: worst.shortfall,
          }
        : null,
      low_rows: lowRows.slice(0, 15).map((r) => ({
        asset_id: r.asset_id,
        asset_name: r.asset_name,
        actual_prod: r.actual_prod,
        target_prod: r.target_prod,
        achievement_pct: r.achievement_pct,
        shortfall: r.shortfall,
      })),
    },
    links: [
      { label: 'Production Data Entry', path: '/production/data-entry' },
      { label: 'Production Dashboard', path: '/production/dashboard' },
      ...(worst
        ? [
            {
              label: `Open ${worst.asset_name}`,
              path: `/assets?glanceAssetId=${encodeURIComponent(worst.asset_id)}`,
            },
          ]
        : []),
    ],
    suggestions: [
      'Are all production machines running?',
      'What needs my attention?',
      'Which spares need restock?',
    ],
  };
}

/**
 * Fleet / production floor questions — not a single-asset ask.
 * e.g. "in production, whether all the machines are running?"
 */
function detectProductionRunningQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;

  // Low-production / under-maintenance questions are different intents
  if (detectLowProductionQuery(message)) return null;
  if (detectProductionMaintenanceQuery(message)) return null;

  // Explicit screen requests stay as navigate
  if (/\b(report|screen|page|menu|open|go to|where is|how do i)\b/.test(t) && /\b(availability|dashboard)\b/.test(t)) {
    return null;
  }

  const aboutMachines =
    /\b(machine|machines|equipment|assets|line|lines|production|shop floor|plant|floor)\b/.test(t);
  if (!aboutMachines) return null;

  const fleetScope =
    /\b(all|every|any|which|whether|are they|is everything|whole|entire|production)\b/.test(t) ||
    /\b(machines|equipment)\b/.test(t);

  const runningAsk =
    /\b(running|run|up|down|working|operational|available|stopped|offline|online|status|ok|fine)\b/.test(
      t,
    ) ||
    /\b(are .+ running|machines running|all .+ running|everything running)\b/.test(t);

  // "production machines" / "in production ... machines" without needing "running"
  const productionFleet =
    /\bproduction\b/.test(t) && /\b(machine|machines|equipment|line|lines)\b/.test(t);

  if (!(fleetScope && (runningAsk || productionFleet))) return null;

  // Named single asset (ASS### / long serial) → leave to ask_asset
  if (/\bass\d+\b/i.test(message) || /\b\d{6,}\b/.test(message)) return null;
  // Specific named asset ask like "is furnace running" without fleet words — allow if "all/production"
  if (
    !/\b(all|every|any|whether|production|machines|equipment|line|lines|shop floor|plant)\b/.test(t) &&
    /\b(furnace|cnc|press|pump|motor|bench)\b/.test(t)
  ) {
    return null;
  }

  return { intent: 'production_running', confidence: 0.92 };
}

/** Short acknowledgements / chit-chat — not asset search. */
function detectAckQuery(message) {
  const raw = String(message || '').trim();
  const t = normalizeText(raw);
  if (!t) return null;

  // Single-token / short phrase only
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 4) return null;

  const byeOnly =
    /^(bye|goodbye|good bye|see you|cya|exit|quit|later)$/i.test(t) ||
    /^(போய்\s*வருகிறேன்|பிறகு|விடைபெறுகிறேன்)$/i.test(raw.trim());
  if (byeOnly) return { intent: 'ack', confidence: 0.98, kind: 'bye' };

  const thanksOnly =
    /^(thanks|thank you|thx|ty|thanks a lot|thankyou)$/i.test(t) ||
    /^(நன்றி|மிக்க\s*நன்றி)$/i.test(raw.trim());
  if (thanksOnly) return { intent: 'ack', confidence: 0.98, kind: 'thanks' };

  const ackOnly =
    /^(ok|okay|okey|okk|k|sure|yep|yeah|yes|yup|alright|all right|fine|cool|great|nice|got it|noted|roger|done|perfect|good|hmm|hmmm|oh|ohh|aha|right|continue|go on|next)$/i.test(
      t,
    ) ||
    /^(சரி|ஓகே|ஓக்கே|சரிங்க|ஆமா|ஆம்|சரி\s*சரி)$/i.test(raw.replace(/\s+/g, ' ').trim());

  if (ackOnly) return { intent: 'ack', confidence: 0.98, kind: 'ack' };

  return null;
}

function ackReply(kind = 'ack') {
  if (kind === 'bye') {
    return {
      reply: "Bye — I'm here whenever you need RIO help again.",
      suggestions: QUICK_SUGGESTIONS.slice(0, 3),
      links: [],
    };
  }
  if (kind === 'thanks') {
    return {
      reply: "You're welcome! What would you like to check next?",
      suggestions: QUICK_SUGGESTIONS,
      links: [],
    };
  }
  return {
    reply:
      "Got it ✅ What would you like to do next?\n" +
      '• Tap a suggestion below, or\n' +
      '• Ask a data question, open a screen, or ask about an asset',
    suggestions: QUICK_SUGGESTIONS,
    links: [],
  };
}

const ASSET_DASHBOARD_LIST_LIMIT = 15;

/**
 * Dashboard retrieval: asset totals (org / branch / department) + assigned / unassigned.
 * Supports combined asks in one message.
 */
const ASSET_TYPE_HINT_STOP = new Set([
  'a', 'an', 'the', 'of', 'to', 'for', 'in', 'on', 'by', 'per', 'is', 'are', 'was', 'were',
  'be', 'been', 'how', 'many', 'much', 'what', 'which', 'who', 'can', 'you', 'i', 'me',
  'please', 'tell', 'get', 'give', 'show', 'list', 'lists', 'listing', 'display', 'count',
  'counts', 'number', 'total', 'totals', 'no', 'nos', 'qty', 'quantity', 'asset', 'assets',
  'type', 'types', 'organisation', 'organization', 'org', 'company', 'branch', 'branches',
  'department', 'departments', 'dept', 'depts', 'assigned', 'unassigned', 'assignment',
  'and', 'or', 'all', 'any', 'some', 'out', 'do', 'does', 'did', 'have', 'has', 'had',
  'there', 'their', 'our', 'we', 'us', 'with', 'from', 'about', 'regarding', 'also',
  'then', 'now', 'current', 'currently', 'available', 'need', 'want', 'would', 'could',
  'may', 'know', 'thecount', 'maintenance', 'maint', 'maintainence', 'initiated',
  'initialize', 'initialized', 'initialised', 'action', 'pending', 'completed', 'complete',
  'finished', 'done', 'progress', 'status', 'statuses', 'summary',
]);

const MAINT_STATUS_LABELS = {
  IN: 'Initiated',
  AP: 'Action Pending',
  IP: 'In Progress',
  CO: 'Completed',
  CA: 'Cancelled',
};

/**
 * Completed maintenance on a mentioned date — count + list.
 * e.g. "list maintenance done on 19/12/2026", "how many maintenance completed yesterday"
 */
function detectMaintenanceDoneListQuery(message) {
  const raw = String(message || '');
  const t = normalizeText(raw);
  if (!t) return null;
  if (!/\b(maint|maintenance|maintainence)\b/.test(t)) return null;
  if (/\b(last maintenance|why .*maint|when was|create|raise|schedule|log)\b/.test(t)) return null;
  if (/\b(open|go to|where is|take me|navigate|screen|page|menu)\b/.test(t) && !/\b(list|count|how many|done|completed)\b/.test(t)) {
    return null;
  }

  const day = parseAssistantDay(raw, { allowDefault: false });
  if (!day) return null;

  const aboutDone =
    /\b(done|completed|complete|finished|performed|carried out|closed)\b/.test(t) ||
    /\b(list|lists|listing|show|display|give|get|tell me|may i know)\b/.test(t) ||
    /\b(count|how many|number of|total|qty|quantity)\b/.test(t);
  if (!aboutDone) return null;

  // Status-only counts without "done/list" stay on maintenance_status_count unless a day is used with completed.
  return {
    intent: 'maintenance_done_list',
    confidence: 0.96,
    day,
    statuses: ['CO'],
  };
}

async function listMaintenanceDoneOnDay(ctx = {}, day) {
  const db = getDb();
  const params = [ctx.orgId, day.date];
  let branchSql = '';
  if (!ctx.hasSuperAccess && ctx.branchId) {
    params.push(ctx.branchId);
    branchSql = ` AND a.branch_id = $${params.length}`;
  }
  const result = await db.query(
    `
    SELECT
      ams.ams_id,
      ams.asset_id,
      COALESCE(a.description, at.text, ams.asset_id) AS asset_name,
      at.text AS asset_type_name,
      mt.text AS maintenance_type_name,
      ams.status,
      COALESCE(ams.act_main_end_date, ams.changed_on, ams.act_maint_st_date)::date AS done_on,
      ams.act_maint_st_date::date AS scheduled_on
    FROM "tblAssetMaintSch" ams
    INNER JOIN "tblAssets" a ON ams.asset_id = a.asset_id
    LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
    LEFT JOIN "tblMaintTypes" mt ON ams.maint_type_id = mt.maint_type_id
    WHERE ams.org_id = $1 AND a.org_id = $1
      AND UPPER(TRIM(COALESCE(ams.status, ''))) = 'CO'
      AND COALESCE(ams.act_main_end_date, ams.changed_on, ams.act_maint_st_date)::date = $2::date
      ${branchSql}
    ORDER BY COALESCE(ams.act_main_end_date, ams.changed_on, ams.act_maint_st_date) DESC, ams.ams_id DESC
    LIMIT 50
    `,
    params,
  );
  return result.rows || [];
}

async function maintenanceDoneListReply(message, ctx = {}, detected = null) {
  const day = detected?.day || parseAssistantDay(message, { allowDefault: false });
  if (!day) {
    return {
      intent: 'maintenance_done_list',
      reply: 'Tell me the date for completed maintenance, for example **yesterday**, **today**, or **19/12/2026**.',
      suggestions: [
        'List maintenance done yesterday',
        'How many maintenance completed today',
        'List maintenance done on 19/12/2026',
      ],
    };
  }

  const rows = await listMaintenanceDoneOnDay(ctx, day);
  const count = rows.length;
  const dayLabel = day.label === day.date ? day.date : `${day.label} (${day.date})`;
  const lines = [];

  if (!count) {
    lines.push(`No completed maintenance on **${dayLabel}**.`);
  } else {
    lines.push(`**${count}** maintenance completed on **${dayLabel}**:`);
    lines.push('');
    rows.slice(0, 20).forEach((row, i) => {
      const type = row.maintenance_type_name || row.asset_type_name || 'Maintenance';
      lines.push(`${i + 1}. **${row.ams_id}** — ${row.asset_id} · ${row.asset_name} · ${type}`);
    });
    if (rows.length > 20) lines.push(`…and ${rows.length - 20} more.`);
  }

  return {
    reply: lines.join('\n'),
    facts: {
      day,
      count,
      rows: rows.slice(0, 30).map((r) => ({
        ams_id: r.ams_id,
        asset_id: r.asset_id,
        asset_name: r.asset_name,
        maintenance_type_name: r.maintenance_type_name,
        done_on: r.done_on,
      })),
    },
    links: [{ label: 'Maintenance List', path: '/maintenance-list' }],
    suggestions: [
      'List maintenance done yesterday',
      'How many maintenance completed today',
      'Count of maintenance Completed',
      'What needs my attention?',
    ],
  };
}
/**
 * Count maintenance list rows by status (Initiated / Action Pending / Completed).
 * e.g. "count of maintenance Initiated", "how many action pending maintenance"
 */
function detectMaintenanceStatusCountQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;
  if (!/\b(maint|maintenance|maintainence)\b/.test(t)) return null;
  if (detectMaintenanceDoneListQuery(message)) return null;

  // Screen / create / shop-floor under-maintenance questions stay on other intents.
  if (
    /\b(create|raise|schedule|log|open|go to|where is|take me|navigate|screen|page|menu)\b/.test(t) &&
    !/\b(count|how many|number of|total|qty|quantity|nos\.?|no\.?\s*of)\b/.test(t)
  ) {
    return null;
  }
  if (detectProductionMaintenanceQuery(message)) return null;
  if (/\b(last maintenance|why .*maint|when was)\b/.test(t)) return null;

  const statuses = [];
  if (/\b(initiated|initialize[dd]?|initiali[sz]ed)\b/.test(t) || /\bstatus\s*in\b/.test(t)) {
    statuses.push('IN');
  }
  if (/\b(action[- ]?pending|pending action)\b/.test(t) || /\bstatus\s*ap\b/.test(t)) {
    statuses.push('AP');
  }
  if (/\b(in[- ]?progress)\b/.test(t) || /\bstatus\s*ip\b/.test(t)) {
    statuses.push('IP');
  }
  if (
    (/\b(completed|complete|finished|done)\b/.test(t) && !/\bincomplete\b/.test(t)) ||
    /\bstatus\s*co\b/.test(t)
  ) {
    statuses.push('CO');
  }

  const wantsCount =
    /\b(count|how many|number of|total|qty|quantity|nos\.?|no\.?\s*of|#\s*of)\b/.test(t) ||
    /\b(may i know|tell me|what is|what's|show|give me)\b/.test(t);
  const wantsStatusSummary =
    /\b(status|statuses|summary)\b/.test(t) &&
    /\b(count|how many|total|summary|breakdown)\b/.test(t);

  if (!statuses.length && !wantsStatusSummary) {
    // "count of maintenance" with no named status → the three list statuses.
    if (wantsCount) {
      return {
        intent: 'maintenance_status_count',
        confidence: 0.9,
        statuses: ['IN', 'AP', 'CO'],
      };
    }
    return null;
  }

  if (!wantsCount && !wantsStatusSummary && !statuses.length) return null;

  return {
    intent: 'maintenance_status_count',
    confidence: 0.95,
    statuses: statuses.length ? [...new Set(statuses)] : ['IN', 'AP', 'CO'],
  };
}

async function getMaintenanceStatusCounts({ orgId, branchId, hasSuperAccess }) {
  const db = getDb();
  const params = [orgId];
  let branchSql = '';
  if (!hasSuperAccess && branchId) {
    params.push(branchId);
    branchSql = ` AND a.branch_id = $${params.length}`;
  }
  const result = await db.query(
    `
    SELECT UPPER(TRIM(COALESCE(ams.status, ''))) AS status, COUNT(*)::int AS qty
    FROM "tblAssetMaintSch" ams
    INNER JOIN "tblAssets" a ON ams.asset_id = a.asset_id
    WHERE ams.org_id = $1 AND a.org_id = $1
    ${branchSql}
    GROUP BY UPPER(TRIM(COALESCE(ams.status, '')))
    `,
    params,
  );
  const byStatus = {};
  let total = 0;
  (result.rows || []).forEach((row) => {
    const code = String(row.status || '').toUpperCase();
    const qty = Number(row.qty) || 0;
    if (!code) return;
    byStatus[code] = qty;
    total += qty;
  });
  return { byStatus, total };
}

async function maintenanceStatusCountReply(message, ctx = {}, detected = null) {
  const focus = detected?.statuses?.length ? detected.statuses : ['IN', 'AP', 'CO'];
  const data = await getMaintenanceStatusCounts(ctx);
  const lines = [];

  if (focus.length === 1) {
    const code = focus[0];
    const label = MAINT_STATUS_LABELS[code] || code;
    const qty = data.byStatus[code] || 0;
    lines.push(`**${label}** maintenance: **${qty}**`);
  } else {
    lines.push('Maintenance List status counts:');
    lines.push('');
    focus.forEach((code) => {
      const label = MAINT_STATUS_LABELS[code] || code;
      lines.push(`• **${label}**: **${data.byStatus[code] || 0}**`);
    });
  }

  const facts = {
    focus,
    counts: Object.fromEntries(focus.map((code) => [code, data.byStatus[code] || 0])),
    total: data.total,
    by_status: data.byStatus,
  };

  return {
    reply: lines.join('\n'),
    facts,
    links: [{ label: 'Maintenance List', path: '/maintenance-list' }],
    suggestions: [
      'Count of maintenance Initiated',
      'Count of maintenance Action Pending',
      'Count of maintenance Completed',
      'What needs my attention?',
    ],
  };
}

/** Leftover words after stripping count/dashboard phrasing — e.g. "count of CNC asset" → "cnc". */
function extractAssetTypeHint(message) {
  const t = normalizeText(message);
  if (!t) return '';
  return t
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9_-]/gi, ''))
    .filter((w) => w && !ASSET_TYPE_HINT_STOP.has(w.toLowerCase()) && !/^\d+$/.test(w))
    .join(' ')
    .trim();
}

function detectAssetDashboardQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;

  if (detectMaintenanceDoneListQuery(message)) return null;
  if (detectMaintenanceStatusCountQuery(message)) return null;
  if (rioAssetGlance.detectEmployeeAssignmentQuery(message)) return null;
  if (rioAssetGlance.detectDecommissionedQuery(message)) return null;

  if (
    /\b(report|screen|page|menu|open|go to|where is|how do i|take me)\b/.test(t) &&
    /\b(dashboard|assets?)\b/.test(t) &&
    !/\b(how many|total|count|number|list|assigned|unassigned|by branch|by department|by org)\b/.test(t)
  ) {
    return null;
  }

  if (
    /\b(spare|spares|restock|reorder|stock|production|low production|below target|machines? running|under maintenance|mapped|mapping)\b/.test(
      t,
    )
  ) {
    return null;
  }

  const typeHint = extractAssetTypeHint(t);
  const aboutAssets = /\b(assets?)\b/.test(t) || /\btotal\b/.test(t) || Boolean(typeHint);
  if (!aboutAssets && !/\b(assigned|unassigned)\b/.test(t)) return null;

  const wantsUnassigned = /\b(un[- ]?assigned|not assigned|without assignment|no assignment)\b/.test(t);
  const byOrg = /\b(organisation|organization|org|company)\b/.test(t);
  const byBranch = /\b(branch(?:es)?)\b/.test(t);
  const byDept = /\b(departments?|depts?)\b/.test(t);
  const wantsTotal =
    /\b(total|how many|count|number of|no\.?\s*of|nos\.?\s*of|#\s*of|quantity of)\b/.test(t) ||
    (/\b(by|per|across|breakdown|distribution|split)\b/.test(t) && (byOrg || byBranch || byDept));

  const wantsList =
    /\b(list|lists|listing|show|shows|display|give|get|which|name|names|give me|can you|list out|tell me)\b/.test(
      t,
    ) ||
    wantsUnassigned ||
    /\bassigned\b/.test(t);

  const comboBreakdown = byOrg && byBranch && byDept;
  const dashboardish =
    wantsTotal ||
    wantsUnassigned ||
    /\bassigned\b/.test(t) ||
    (aboutAssets && (byOrg || byBranch || byDept)) ||
    (Boolean(typeHint) && (wantsTotal || wantsList || /\b(assets?)\b/.test(t)));

  if (!dashboardish) return null;
  if (
    !/\b(assets?)\b/.test(t) &&
    !wantsUnassigned &&
    !/\bassigned\b/.test(t) &&
    !(typeHint && wantsTotal)
  ) {
    return null;
  }

  const facets = {
    totals: Boolean(wantsTotal || comboBreakdown || byOrg || (!/\bassigned\b/.test(t) && !wantsUnassigned)),
    by_org: Boolean(byOrg || wantsTotal || comboBreakdown),
    by_branch: Boolean(byBranch || comboBreakdown),
    by_dept: Boolean(byDept || comboBreakdown),
    assigned: /\bassigned\b/.test(t),
    unassigned: Boolean(wantsUnassigned),
    list: Boolean(wantsList || Boolean(typeHint)),
    type_hint: typeHint || null,
  };

  // Specific type count — keep org total out of the headline
  if (facets.type_hint) {
    facets.totals = true;
    facets.by_org = false;
    if (!byBranch) facets.by_branch = false;
    if (!byDept) facets.by_dept = false;
  }

  if ((facets.assigned || facets.unassigned) && !wantsTotal && !byBranch && !byDept && !byOrg) {
    facets.totals = true;
    facets.by_org = true;
    facets.by_branch = false;
    facets.by_dept = false;
  }

  if (
    !facets.totals &&
    !facets.by_branch &&
    !facets.by_dept &&
    !facets.assigned &&
    !facets.unassigned
  ) {
    facets.totals = true;
    facets.by_org = true;
  }

  return { intent: 'asset_dashboard', confidence: 0.93, facets };
}

function assetDashboardBranchFilter({ branchId, hasSuperAccess }) {
  if (hasSuperAccess || !branchId) return { sql: '', params: [] };
  return { sql: ' AND a.branch_id = $2', params: [branchId] };
}

function compactTypeName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Light plural stem so "furnaces" / "fans" still match Furnace / Fan. */
function stemTypeHint(hint) {
  return String(hint || '')
    .toLowerCase()
    .split(/\s+/)
    .map((w) => {
      if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
      if (w.length > 3 && w.endsWith('ses')) return w.slice(0, -2);
      if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
      return w;
    })
    .join(' ')
    .trim();
}

async function resolveAssetTypeFilter({ orgId, hint }) {
  const raw = String(hint || '').trim();
  if (!raw) return null;
  const db = getDb();
  const { rows: types } = await db.query(
    `
    SELECT asset_type_id, text AS type_name
      FROM "tblAssetTypes"
     WHERE ($1::text IS NULL OR org_id = $1 OR org_id IS NULL)
    `,
    [orgId || null],
  );

  const stemmed = stemTypeHint(raw);
  const hintNorm = normalizeText(stemmed || raw);
  const hintCompact = compactTypeName(stemmed || raw);
  const hintTokens = hintNorm.split(/\s+/).filter(Boolean);

  const matched = [];
  for (const ty of types) {
    const name = normalizeText(ty.type_name);
    const compact = compactTypeName(ty.type_name);
    if (!name) continue;
    const exact = name === hintNorm || compact === hintCompact;
    const contains =
      name.includes(hintNorm) ||
      (hintCompact.length >= 3 && compact.includes(hintCompact));
    const tokens = hintTokens.length > 0 && hintTokens.every((tok) => name.includes(tok) || compact.includes(tok));
    let fuzzy = false;
    if (!exact && !contains && !tokens && hintCompact.length >= 4) {
      const d = catalog.editDistance(hintCompact, compact);
      fuzzy = d > 0 && d <= (hintCompact.length >= 8 ? 2 : 1);
    }
    if (exact || contains || tokens || fuzzy) {
      matched.push({
        asset_type_id: ty.asset_type_id,
        type_name: ty.type_name,
        exact,
      });
    }
  }

  // Prefer exact type name when present, but keep partial matches (CNC → CNC + CNC Machining Centre)
  const typeIds = [...new Set(matched.map((m) => m.asset_type_id).filter(Boolean))];
  return {
    hint: raw,
    stem: stemmed || raw,
    type_ids: typeIds,
    matched_types: matched,
  };
}

function assetTypeFilterSql(typeFilter, params) {
  if (!typeFilter?.hint) return '';
  const parts = [];
  if (typeFilter.type_ids?.length) {
    params.push(typeFilter.type_ids);
    parts.push(`a.asset_type_id = ANY($${params.length}::text[])`);
  }
  params.push(`%${String(typeFilter.stem || typeFilter.hint).toLowerCase()}%`);
  parts.push(`LOWER(COALESCE(a.text, '')) LIKE $${params.length}`);
  return ` AND (${parts.join(' OR ')})`;
}

async function getAssetDashboardGlance({ orgId, branchId, hasSuperAccess, facets }) {
  const db = getDb();
  const f = facets || {};
  const br = assetDashboardBranchFilter({ branchId, hasSuperAccess });
  const typeFilter = f.type_hint
    ? await resolveAssetTypeFilter({ orgId, hint: f.type_hint })
    : null;
  const baseParams = [orgId, ...br.params];
  const typeSql = assetTypeFilterSql(typeFilter, baseParams);

  const orgRow = await db
    .query(`SELECT org_id, text AS org_name FROM "tblOrgs" WHERE org_id = $1`, [orgId])
    .catch(() => ({ rows: [] }));

  const totalRes = await db.query(
    `SELECT COUNT(*)::int AS n FROM "tblAssets" a WHERE a.org_id = $1${br.sql}${typeSql}`,
    baseParams,
  );
  const total = totalRes.rows[0]?.n || 0;

  const assignedCountRes = await db.query(
    `
    SELECT COUNT(DISTINCT a.asset_id)::int AS n
      FROM "tblAssets" a
      INNER JOIN "tblAssetAssignments" aa
        ON a.asset_id = aa.asset_id
       AND aa.action = 'A'
       AND aa.latest_assignment_flag = true
     WHERE a.org_id = $1
     ${br.sql}
     ${typeSql}
    `,
    baseParams,
  );
  const assignedCount = assignedCountRes.rows[0]?.n || 0;

  const unassignedCountRes = await db.query(
    `
    SELECT COUNT(*)::int AS n
      FROM "tblAssets" a
      LEFT JOIN "tblAssetAssignments" aa
        ON a.asset_id = aa.asset_id
       AND aa.action = 'A'
       AND aa.latest_assignment_flag = true
     WHERE a.org_id = $1
       AND aa.asset_id IS NULL
       ${br.sql}
       ${typeSql}
    `,
    baseParams,
  );
  const unassignedCount = unassignedCountRes.rows[0]?.n || 0;

  let byBranch = [];
  if (f.by_branch) {
    const { rows } = await db.query(
      `
      SELECT COALESCE(b.text, '(no branch)') AS name,
             COALESCE(b.branch_id, '') AS id,
             COUNT(*)::int AS count
        FROM "tblAssets" a
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
       WHERE a.org_id = $1
       ${br.sql}
       ${typeSql}
       GROUP BY b.branch_id, b.text
       ORDER BY count DESC, name ASC
      `,
      baseParams,
    );
    byBranch = rows;
  }

  let byDept = [];
  if (f.by_dept) {
    const { rows } = await db.query(
      `
      SELECT COALESCE(d.text, '(no department)') AS name,
             COALESCE(d.dept_id, '') AS id,
             COUNT(DISTINCT a.asset_id)::int AS count
        FROM "tblAssets" a
        LEFT JOIN "tblAssetAssignments" aa
          ON a.asset_id = aa.asset_id
         AND aa.action = 'A'
         AND aa.latest_assignment_flag = true
        LEFT JOIN "tblDepartments" d ON d.dept_id = aa.dept_id
       WHERE a.org_id = $1
       ${br.sql}
       ${typeSql}
       GROUP BY d.dept_id, d.text
       ORDER BY count DESC, name ASC
      `,
      baseParams,
    );
    byDept = rows;
  }

  let assignedList = [];
  if (f.assigned && f.list) {
    const { rows } = await db.query(
      `
      SELECT DISTINCT ON (a.asset_id)
             a.asset_id,
             a.text AS asset_name,
             a.serial_number,
             a.branch_id,
             b.text AS branch_name,
             aa.dept_id,
             d.text AS dept_name
        FROM "tblAssets" a
        INNER JOIN "tblAssetAssignments" aa
          ON a.asset_id = aa.asset_id
         AND aa.action = 'A'
         AND aa.latest_assignment_flag = true
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
        LEFT JOIN "tblDepartments" d ON d.dept_id = aa.dept_id
       WHERE a.org_id = $1
       ${br.sql}
       ${typeSql}
       ORDER BY a.asset_id, a.text ASC
       LIMIT ${ASSET_DASHBOARD_LIST_LIMIT}
      `,
      baseParams,
    );
    assignedList = rows;
  }

  let unassignedList = [];
  if (f.unassigned && f.list) {
    const { rows } = await db.query(
      `
      SELECT a.asset_id,
             a.text AS asset_name,
             a.serial_number,
             a.branch_id,
             b.text AS branch_name,
             a.current_status
        FROM "tblAssets" a
        LEFT JOIN "tblAssetAssignments" aa
          ON a.asset_id = aa.asset_id
         AND aa.action = 'A'
         AND aa.latest_assignment_flag = true
        LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
       WHERE a.org_id = $1
         AND aa.asset_id IS NULL
         ${br.sql}
         ${typeSql}
       ORDER BY a.text ASC, a.asset_id ASC
       LIMIT ${ASSET_DASHBOARD_LIST_LIMIT}
      `,
      baseParams,
    );
    unassignedList = rows;
  }

  let typeBreakdown = [];
  let typeAssets = [];
  if (typeFilter) {
    const brk = await db.query(
      `
      SELECT COALESCE(at.text, a.text, '(unknown)') AS name,
             a.asset_type_id AS id,
             COUNT(*)::int AS count
        FROM "tblAssets" a
        LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
       WHERE a.org_id = $1
       ${br.sql}
       ${typeSql}
       GROUP BY a.asset_type_id, at.text, a.text
       ORDER BY count DESC, name ASC
      `,
      baseParams,
    );
    // Collapse by type name when type id exists
    const byType = new Map();
    for (const r of brk.rows) {
      const key = r.id || r.name;
      const cur = byType.get(key) || { name: r.name, id: r.id, count: 0 };
      cur.count += r.count;
      byType.set(key, cur);
    }
    typeBreakdown = [...byType.values()].sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)));

    if (f.list) {
      const listed = await db.query(
        `
        SELECT a.asset_id,
               a.text AS asset_name,
               a.serial_number,
               a.current_status,
               at.text AS type_name,
               b.text AS branch_name
          FROM "tblAssets" a
          LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
          LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
         WHERE a.org_id = $1
         ${br.sql}
         ${typeSql}
         ORDER BY a.text ASC, a.asset_id ASC
         LIMIT ${ASSET_DASHBOARD_LIST_LIMIT}
        `,
        baseParams,
      );
      typeAssets = listed.rows;
    }
  }

  return {
    org_id: orgId,
    org_name: orgRow.rows[0]?.org_name || orgId,
    total,
    assigned_count: assignedCount,
    unassigned_count: unassignedCount,
    by_branch: byBranch,
    by_dept: byDept,
    assigned_list: assignedList,
    unassigned_list: unassignedList,
    type_hint: typeFilter?.hint || null,
    type_matched: Boolean(typeFilter && (typeFilter.type_ids.length || total > 0)),
    type_breakdown: typeBreakdown,
    type_assets: typeAssets,
    facets: f,
  };
}

function formatAssetDashRow(a, i) {
  let line = `${i + 1}. **${a.asset_id}** — ${a.asset_name || a.text || a.asset_id}`;
  if (a.serial_number) line += ` · ${a.serial_number}`;
  const meta = [];
  if (a.branch_name) meta.push(a.branch_name);
  if (a.dept_name) meta.push(a.dept_name);
  if (meta.length) line += ` (${meta.join(' · ')})`;
  return line;
}

async function assetDashboardReply(message, ctx) {
  const detected = detectAssetDashboardQuery(message) || { facets: {} };
  const facets = detected.facets || {};
  const data = await getAssetDashboardGlance({
    orgId: ctx.orgId,
    branchId: ctx.branchId,
    hasSuperAccess: ctx.hasSuperAccess,
    facets,
  });

  const lines = [];
  if (facets.type_hint) {
    const label = facets.type_hint.toUpperCase() === facets.type_hint ? facets.type_hint : facets.type_hint;
    if (!data.total) {
      lines.push(
        `No assets matched **${facets.type_hint}**. Try the asset type name (e.g. CNC, Furnace, Hydraulic Press).`,
      );
    } else {
      lines.push(
        `**${label} assets:** **${data.total}**` +
          (data.type_breakdown?.length > 1 ? ` across **${data.type_breakdown.length}** types` : ''),
      );
      lines.push(`Assigned **${data.assigned_count}** · Unassigned **${data.unassigned_count}**`);
      if ((data.type_breakdown || []).length > 1) {
        lines.push('', '**By type:**');
        data.type_breakdown.forEach((r, i) => {
          lines.push(`${i + 1}. **${r.name}** — **${r.count}**`);
        });
      }
      if (facets.list && (data.type_assets || []).length) {
        lines.push('', '**Assets:**');
        data.type_assets.forEach((a, i) => {
          lines.push(
            `${i + 1}. **${a.asset_id}** — ${a.asset_name}` +
              (a.type_name && a.type_name !== a.asset_name ? ` · ${a.type_name}` : '') +
              (a.serial_number ? ` · ${a.serial_number}` : '') +
              (a.current_status ? ` · ${a.current_status}` : '') +
              (a.branch_name ? ` (${a.branch_name})` : ''),
          );
        });
        if (data.total > data.type_assets.length) {
          lines.push(`…and **${data.total - data.type_assets.length}** more.`);
        }
      }
    }
  } else if (facets.totals || facets.by_org) {
    lines.push(
      `**Organisation (${data.org_name} / ${data.org_id}):** **${data.total}** asset${data.total === 1 ? '' : 's'}`,
    );
    lines.push(`Assigned **${data.assigned_count}** · Unassigned **${data.unassigned_count}**`);
  }

  if (facets.by_branch && data.by_branch.length) {
    if (lines.length) lines.push('');
    lines.push('**By branch:**');
    data.by_branch.forEach((r, i) => {
      lines.push(`${i + 1}. **${r.name}** — **${r.count}**`);
    });
  }

  if (facets.by_dept && data.by_dept.length) {
    if (lines.length) lines.push('');
    lines.push('**By department** (from active assignment):');
    data.by_dept.forEach((r, i) => {
      lines.push(`${i + 1}. **${r.name}** — **${r.count}**`);
    });
  }

  if (facets.assigned) {
    if (lines.length) lines.push('');
    lines.push(`**Assigned assets:** **${data.assigned_count}**`);
    if (facets.list && data.assigned_list.length) {
      data.assigned_list.forEach((a, i) => lines.push(formatAssetDashRow(a, i)));
      if (data.assigned_count > data.assigned_list.length) {
        lines.push(
          `…and **${data.assigned_count - data.assigned_list.length}** more (open Assets to see all).`,
        );
      }
    } else if (facets.list && !data.assigned_list.length) {
      lines.push('No assigned assets in scope.');
    }
  }

  if (facets.unassigned) {
    if (lines.length) lines.push('');
    lines.push(`**Unassigned assets:** **${data.unassigned_count}**`);
    if (facets.list && data.unassigned_list.length) {
      data.unassigned_list.forEach((a, i) => lines.push(formatAssetDashRow(a, i)));
      if (data.unassigned_count > data.unassigned_list.length) {
        lines.push(
          `…and **${data.unassigned_count - data.unassigned_list.length}** more (open Assets to see all).`,
        );
      }
    } else if (facets.list && !data.unassigned_list.length) {
      lines.push('No unassigned assets in scope.');
    }
  }

  if (!lines.length) {
    lines.push(
      `**${data.org_name}:** **${data.total}** assets (Assigned **${data.assigned_count}** · Unassigned **${data.unassigned_count}**).`,
    );
  }

  return {
    reply: lines.join('\n'),
    facts: {
      org_id: data.org_id,
      org_name: data.org_name,
      total: data.total,
      assigned_count: data.assigned_count,
      unassigned_count: data.unassigned_count,
      by_branch: data.by_branch,
      by_dept: data.by_dept,
      assigned_list: data.assigned_list,
      unassigned_list: data.unassigned_list,
      type_hint: data.type_hint,
      type_breakdown: data.type_breakdown,
      type_assets: data.type_assets,
      facets,
    },
    links: [
      { label: 'Dashboard', path: '/dashboard' },
      { label: 'Assets', path: '/assets' },
      { label: 'Asset Assignment', path: '/asset-assignment' },
    ],
    suggestions: [
      'Total assets by organisation, branch and department',
      'List unassigned assets',
      'List assigned assets',
      'What needs my attention?',
    ],
  };
}

function detectChatIntent(message) {
  const bridged = assistantLanguage.bridgeForIntent(message);
  const t = normalizeText(bridged);
  if (!t) return { intent: 'unknown', confidence: 0 };

  const ack = detectAckQuery(message);
  if (ack) return ack;

  if (
    /\b(help|what can you|capabilities|commands)\b/.test(t) ||
    t === 'hi' ||
    t === 'hello' ||
    t === 'hey'
  ) {
    return { intent: 'help', confidence: 0.95 };
  }

  const earlyMaintDone = detectMaintenanceDoneListQuery(bridged || message);
  if (earlyMaintDone) return earlyMaintDone;

  const earlyMaintStatus = detectMaintenanceStatusCountQuery(bridged || message);
  if (earlyMaintStatus) return earlyMaintStatus;

  if (
    /\b(what needs my attention|what needs attention|my queue|pending approvals|ops summary|status of work)\b/.test(
      t,
    ) ||
    (/\b(attention|pending)\b/.test(t) && /\b(what|needs|queue|summary)\b/.test(t))
  ) {
    return { intent: 'ops_summary', confidence: 0.85 };
  }

  // Data / fleet questions first (don't bounce to a report or single-asset picker)
  const stockQ = detectSpareStockQuery(bridged);
  if (stockQ) return stockQ;

  const maintDoneList = detectMaintenanceDoneListQuery(bridged || message);
  if (maintDoneList) return maintDoneList;

  const maintStatusCount = detectMaintenanceStatusCountQuery(bridged || message);
  if (maintStatusCount) return maintStatusCount;

  const empAssignWizard = rioEmpAssign.detectEmpAssignQuery(message);
  if (empAssignWizard) return empAssignWizard;

  const deptAssign = rioDeptAssign.detectDeptAssignQuery(bridged);
  if (deptAssign) return deptAssign;

  const empAssign = rioAssetGlance.detectEmployeeAssignmentQuery(bridged);
  if (empAssign) return empAssign;

  const decommQ = rioAssetGlance.detectDecommissionedQuery(bridged);
  if (decommQ) return decommQ;

  const assetDash = detectAssetDashboardQuery(bridged);
  if (assetDash) return assetDash;

  const prodMaint = detectProductionMaintenanceQuery(bridged);
  if (prodMaint) return prodMaint;

  const lowProd = detectLowProductionQuery(bridged);
  if (lowProd) return lowProd;

  const prodRun = detectProductionRunningQuery(bridged);
  if (prodRun) return prodRun;

  const mapQ = detectSpareAssetMapQuery(bridged);
  if (mapQ) return mapQ;

  if (
    /\b(restock|re-stock|reorder|re-order|need(s)? restock|stock alert|low spare|fast.?moving spare|often moving)\b/.test(
      t,
    ) ||
    (/\b(which|what|list|show)\b/.test(t) &&
      /\b(spare|spares|stock)\b/.test(t) &&
      /\b(restock|reorder|buy|purchase|order|alert)\b/.test(t))
  ) {
    return { intent: 'spare_restock', confidence: 0.9 };
  }

  const looksLikeCreateCm =
    /\b(create|raise|schedule)\b/.test(t) &&
    /\b(breakdown|corrective|maintenance)\b/.test(t) &&
    !/\b(consumption|forecast|history|status report|approval)\b/.test(t);

  const looksLikeAssetAsk =
    (/\b(last maintenance|why .*maint|when was|ask |status of|went for)\b/.test(t) ||
      /\bASS\d+\b/i.test(message) ||
      /\b\d{6,}\b/.test(message)) &&
    !/\b(consumption|forecast|history report|approval|dashboard|availability|spare|stock|quantity|restock|production|machines|running|mapped|mapping|output|yesterday|today|unassigned|assigned|organisation|organization|branch|department)\b/.test(
      t,
    ) &&
    !detectProductionRunningQuery(bridged) &&
    !detectLowProductionQuery(bridged) &&
    !detectProductionMaintenanceQuery(bridged) &&
    !detectSpareAssetMapQuery(bridged) &&
    !detectMaintenanceDoneListQuery(bridged || message) &&
    !detectMaintenanceStatusCountQuery(bridged || message) &&
    !detectAssetDashboardQuery(bridged);

  const looksLikeDataQuestion =
    /\b(how many|which|any|is there|are there|less than|greater than|below|above|under|over|minimum|maximum|low stock|all .+ running|machines running|whether|restock|low production|below target|under maintenance|total assets|unassigned|assigned assets|by branch|by department|count of maintenance|maintenance initiated|action pending)\b/.test(
      t,
    ) ||
    Boolean(detectMaintenanceDoneListQuery(bridged || message)) ||
    Boolean(detectMaintenanceStatusCountQuery(bridged || message)) ||
    Boolean(detectProductionRunningQuery(bridged)) ||
    Boolean(detectLowProductionQuery(bridged)) ||
    Boolean(detectProductionMaintenanceQuery(bridged)) ||
    Boolean(detectAssetDashboardQuery(bridged)) ||
    Boolean(rioAssetGlance.detectEmployeeAssignmentQuery(bridged)) ||
    Boolean(rioAssetGlance.detectDecommissionedQuery(bridged));

  const nav = matchNavGuide(bridged);
  const wantsScreen =
    /\b(where|how do i|open|go to|show me the|find the|navigate|menu|screen|page|take me|i need the|i want the)\b/.test(
      t,
    ) ||
    (/\bi need\b/.test(t) && /\b(report|approval|dashboard|history|schedule)\b/.test(t)) ||
    (/\breport\b/.test(t) && !looksLikeDataQuestion);

  // Screen requests — but not when user is asking a data/filter question
  if (nav && wantsScreen && !looksLikeAssetAsk && !looksLikeCreateCm && !looksLikeDataQuestion) {
    return {
      intent: 'navigate',
      confidence: Math.min(0.98, 0.7 + (nav.score || 40) / 200),
      guide: nav,
    };
  }
  if (
    nav &&
    !looksLikeAssetAsk &&
    !looksLikeCreateCm &&
    !looksLikeDataQuestion &&
    (nav.score || 0) >= 50
  ) {
    return { intent: 'navigate', confidence: 0.85, guide: nav };
  }

  const voiceIntent = voice.detectIntent(bridged);
  if (voiceIntent.intent === 'create_cm' || looksLikeCreateCm) {
    return { intent: 'create_cm', confidence: voiceIntent.confidence || 0.8 };
  }
  if (voiceIntent.intent === 'ask_asset' || looksLikeAssetAsk) {
    return { intent: 'ask_asset', confidence: voiceIntent.confidence || 0.75 };
  }

  if (nav && !looksLikeDataQuestion) return { intent: 'navigate', confidence: 0.7, guide: nav };

  return { intent: 'help', confidence: 0.4 };
}

async function getOpsSummary({ orgId, branchId, hasSuperAccess }) {
  const db = getDb();
  const spareSummary = await sparePartManagementModel.getSparePartManagementSummary(
    orgId,
    branchId || null,
    Boolean(hasSuperAccess),
  );

  const params = [];
  let orgSql = '';
  if (orgId) {
    params.push(orgId);
    orgSql = ` AND org_id = $${params.length}`;
  }

  const [openBr, openMaint] = await Promise.all([
    db.query(
      `
      SELECT COUNT(*)::int AS qty
      FROM "tblAssetBRDet"
      WHERE COALESCE(status, '') NOT IN ('CO', 'CF', 'CA', 'CL')
      ${orgSql}
    `,
      params,
    ),
    db.query(
      `
      SELECT COUNT(*)::int AS qty
      FROM "tblAssetMaintSch"
      WHERE status IN ('IN', 'IP', 'AP')
      ${orgId ? ` AND asset_id IN (SELECT asset_id FROM "tblAssets" WHERE org_id = $1)` : ''}
    `,
      orgId ? [orgId] : [],
    ),
  ]);

  let restockOpen = 0;
  let restockCritical = 0;
  try {
    const restock = await spareRestockService.syncRestockAlerts({
      orgId,
      branchId: branchId || null,
      hasSuperAccess: Boolean(hasSuperAccess),
    });
    restockOpen = restock.summary?.open ?? restock.summary?.total ?? 0;
    restockCritical = restock.summary?.critical || 0;
  } catch (_) {
    restockOpen = await spareRestockService.getOpenRestockCount(orgId);
  }

  return {
    pending_spare_approvals: spareSummary.pending_approvals || 0,
    issued_last_30_days: spareSummary.issued_last_30_days || 0,
    on_hand_units: spareSummary.on_hand_units || 0,
    open_breakdowns: openBr.rows[0]?.qty || 0,
    open_maintenance: openMaint.rows[0]?.qty || 0,
    restock_alerts_open: restockOpen,
    restock_alerts_critical: restockCritical,
  };
}

async function spareRestockReply(ctx) {
  const data = await spareRestockService.getRestockAlerts({
    orgId: ctx.orgId,
    branchId: ctx.branchId || null,
    hasSuperAccess: Boolean(ctx.hasSuperAccess),
    sync: true,
  });
  const rows = data.rows || [];
  if (!rows.length) {
    return {
      reply:
        'No restock intimations right now. Fast-moving parts are above minimum / reorder levels.',
      facts: data.summary,
      links: [
        { label: 'Restock alerts', path: '/spare-part-management' },
        { label: 'Purchase requirement', path: '/reports/purchase-requirement' },
      ],
      suggestions: QUICK_SUGGESTIONS,
    };
  }
  const lines = [
    `**${data.summary.total}** spare part(s) need restock` +
      ` (**${data.summary.critical}** critical · **${data.summary.warn}** warn` +
      (data.summary.fast ? ` · **${data.summary.fast}** Fast-moving` : '') +
      '):',
    '',
  ];
  rows.slice(0, 12).forEach((r, i) => {
    lines.push(
      `${i + 1}. **${r.part_code}** — ${r.description}: on-hand **${r.on_hand}**` +
        (r.minimum_stock != null ? `, min ${r.minimum_stock}` : '') +
        (r.re_order_level != null ? `, reorder ${r.re_order_level}` : '') +
        ` · ${r.severity}` +
        (r.suggested_qty ? ` · suggest +${r.suggested_qty}` : '') +
        (r.reason ? ` — ${r.reason}` : ''),
    );
  });
  if (rows.length > 12) lines.push(`…and ${rows.length - 12} more.`);
  return {
    reply: lines.join('\n'),
    facts: { summary: data.summary, parts: rows.slice(0, 20) },
    links: [
      { label: 'Open restock alerts', path: '/spare-part-management' },
      { label: 'Purchase requirement', path: '/reports/purchase-requirement' },
    ],
    suggestions: [
      'What needs my attention?',
      'Spare parts less than 20',
      'I need spare part consumption report',
    ],
  };
}

async function getProductionMachinesGlance({ orgId }) {
  const db = getDb();
  let machines = [];
  let scope = 'production_lines';
  try {
    machines = await productionModel.listProductionLineMachines(orgId);
  } catch (_) {
    machines = [];
  }

  // Fallback: active assets if no production lines configured
  if (!machines.length) {
    scope = 'all_active_assets';
    const { rows } = await db.query(
      `
      SELECT a.asset_id, a.text AS asset_name, a.text, a.serial_number,
             a.asset_type_id, at.text AS asset_type_name
        FROM "tblAssets" a
        LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
       WHERE a.org_id = $1
         AND UPPER(COALESCE(a.current_status, '')) NOT IN ('SCRAPPED', 'INACTIVE', 'DISPOSED')
       ORDER BY a.text ASC
       LIMIT 80
    `,
      [orgId],
    );
    machines = rows;
  }

  const assetIds = machines.map((m) => m.asset_id).filter(Boolean);
  if (!assetIds.length) {
    return {
      scope: 'none',
      total: 0,
      running: 0,
      down: 0,
      machines: [],
      down_list: [],
    };
  }

  const [downRows, brRows] = await Promise.all([
    db.query(
      `
      SELECT DISTINCT ON (m.asset_id)
             m.asset_id, m.break_start, m.reason, m.machaval_id
        FROM "tblMachAvail" m
       WHERE m.org_id = $1
         AND m.asset_id = ANY($2::text[])
         AND m.break_end IS NULL
       ORDER BY m.asset_id, m.break_start DESC
    `,
      [orgId, assetIds],
    ),
    db.query(
      `
      SELECT DISTINCT ON (br.asset_id)
             br.asset_id, br.abr_id, br.status, br.created_on
        FROM "tblAssetBRDet" br
       WHERE br.org_id = $1
         AND br.asset_id = ANY($2::text[])
         AND COALESCE(br.status, '') NOT IN ('CO', 'CF', 'CA', 'CL')
       ORDER BY br.asset_id, br.created_on DESC NULLS LAST
    `,
      [orgId, assetIds],
    ),
  ]);

  const downtimeByAsset = new Map(downRows.rows.map((r) => [r.asset_id, r]));
  const brByAsset = new Map(brRows.rows.map((r) => [r.asset_id, r]));

  const enriched = machines.map((m) => {
    const dt = downtimeByAsset.get(m.asset_id);
    const br = brByAsset.get(m.asset_id);
    const reasons = [];
    if (dt) reasons.push(dt.reason ? `Downtime: ${dt.reason}` : 'Open downtime');
    if (br) reasons.push(`Open breakdown ${br.abr_id} (${br.status})`);
    const running = !dt && !br;
    return {
      asset_id: m.asset_id,
      asset_name: m.asset_name || m.text,
      running,
      status: running ? 'Running' : 'Not running',
      reasons,
      downtime: dt
        ? { machaval_id: dt.machaval_id, break_start: dt.break_start, reason: dt.reason }
        : null,
      breakdown: br
        ? { abr_id: br.abr_id, status: br.status, created_on: br.created_on }
        : null,
    };
  });

  const downList = enriched.filter((m) => !m.running);
  return {
    scope,
    total: enriched.length,
    running: enriched.length - downList.length,
    down: downList.length,
    machines: enriched,
    down_list: downList,
  };
}

async function productionRunningReply(ctx) {
  const g = await getProductionMachinesGlance({ orgId: ctx.orgId });
  if (!g.total) {
    return {
      reply:
        'No production-line machines are configured yet. Assign assets under Production → Lines, or ask about a specific asset.',
      facts: g,
      links: [
        { label: 'Production Lines', path: '/production/lines' },
        { label: 'Machine Availability', path: '/production/machine-availability' },
      ],
      suggestions: QUICK_SUGGESTIONS,
    };
  }

  const allOk = g.down === 0;
  const lines = [
    allOk
      ? `Yes — all **${g.total}** production machines look running right now.`
      : `No — **${g.running}** of **${g.total}** production machines are running; **${g.down}** are not.`,
  ];

  if (g.down_list.length) {
    lines.push('', 'Not running:');
    g.down_list.slice(0, 10).forEach((m, i) => {
      const why = (m.reasons || []).join('; ') || 'Issue on file';
      lines.push(`${i + 1}. **${m.asset_id}** — ${m.asset_name}: ${why}`);
    });
    if (g.down_list.length > 10) {
      lines.push(`…and ${g.down_list.length - 10} more.`);
    }
  } else {
    lines.push('', 'Checked open downtime (Machine Availability) and open breakdowns — none for these machines.');
  }

  return {
    reply: lines.join('\n'),
    facts: {
      total: g.total,
      running: g.running,
      down: g.down,
      down_list: g.down_list.map((m) => ({
        asset_id: m.asset_id,
        asset_name: m.asset_name,
        reasons: m.reasons,
      })),
    },
    links: [
      { label: 'Machine Availability', path: '/production/machine-availability' },
      { label: 'Production Dashboard', path: '/production/dashboard' },
      ...g.down_list.slice(0, 3).map((m) => ({
        label: `Open ${m.asset_name || m.asset_id}`,
        path: `/assets?glanceAssetId=${encodeURIComponent(m.asset_id)}`,
      })),
    ],
    suggestions: [
      'What needs my attention?',
      'Spare parts less than 20',
      'Ask Furnace last maintenance',
    ],
  };
}

async function getLowStockSpares({ orgId, threshold = 20, op = 'lt', limit = 15 }) {
  const db = getDb();
  const thr = Math.max(0, parseInt(threshold, 10) || 20);
  const cmp =
    op === 'lte' ? '<=' : op === 'gt' ? '>' : op === 'gte' ? '>=' : '<';
  const params = [orgId, thr, limit];
  const { rows } = await db.query(
    `
    SELECT
      ind.spc_id AS part_code,
      COALESCE(c.text, ind.spc_id) AS description,
      COALESCE(NULLIF(BTRIM(c.uom), ''), u.uom) AS uom,
      COUNT(*) FILTER (WHERE COALESCE(ind.is_used, 0) = 0)::int AS on_hand
    FROM "tblSPIndDet" ind
    LEFT JOIN "tblSPCategory" c ON c.spc_id = ind.spc_id AND c.org_id = ind.org_id
    LEFT JOIN "tblUom" u ON u.uom_id = NULLIF(BTRIM(c.uom), '')
    WHERE ind.org_id = $1
      AND ind.spc_id IS NOT NULL
    GROUP BY ind.spc_id, c.text, COALESCE(NULLIF(BTRIM(c.uom), ''), u.uom)
    HAVING COUNT(*) FILTER (WHERE COALESCE(ind.is_used, 0) = 0) ${cmp} $2
    ORDER BY on_hand ASC, ind.spc_id ASC
    LIMIT $3
    `,
    params,
  );
  return { rows, threshold: thr, op: cmp };
}

async function spareStockReply(message, ctx) {
  const parsed = detectSpareStockQuery(message) || { threshold: 20, op: 'lt' };
  const data = await getLowStockSpares({
    orgId: ctx.orgId,
    threshold: parsed.threshold,
    op: parsed.op,
  });
  const label =
    data.op === '<='
      ? `≤ ${data.threshold}`
      : data.op === '<'
        ? `< ${data.threshold}`
        : data.op === '>='
          ? `≥ ${data.threshold}`
          : `> ${data.threshold}`;

  if (!data.rows.length) {
    return {
      reply: `No spare parts found with on-hand quantity ${label}.`,
      facts: { threshold: data.threshold, op: data.op, count: 0 },
      links: [
        { label: 'Spare part consumption report', path: '/spare-part-management' },
        { label: 'Purchase requirement', path: '/reports/purchase-requirement' },
      ],
      suggestions: [
        'Spare parts less than 50',
        'What needs my attention?',
        'I need spare part consumption report',
      ],
    };
  }

  const lines = data.rows.map(
    (r, i) =>
      `${i + 1}. **${r.part_code}** — ${r.description || r.part_code}: **${r.on_hand}** ${r.uom || ''}`.trim(),
  );
  return {
    reply: `Spare parts with on-hand ${label} (${data.rows.length} shown):\n${lines.join('\n')}`,
    facts: {
      threshold: data.threshold,
      op: data.op,
      count: data.rows.length,
      parts: data.rows,
    },
    links: [
      { label: 'Spare part consumption / forecast', path: '/spare-part-management' },
      { label: 'Purchase requirement', path: '/reports/purchase-requirement' },
    ],
    suggestions: [
      'Spare parts less than 10',
      'What needs my attention?',
      'I need spare part consumption report',
    ],
  };
}

function helpReply() {
  return {
    reply:
      "I can help with:\n" +
      '• Answer data questions (e.g. spares on-hand less than 20)\n' +
      '• Find any RIO screen / report / module\n' +
      '• Ask an asset (type or tap the mic)\n' +
      '• Create corrective maintenance (confirm first)\n' +
      '• What needs attention',
    suggestions: QUICK_SUGGESTIONS,
    links: [],
  };
}

function navigateReply(guide) {
  const links = [];
  if (guide.path) links.push({ label: `Open ${guide.title}`, path: guide.path });
  const alts = Array.isArray(guide.alternates) ? guide.alternates : [];
  for (const alt of alts.slice(0, 3)) {
    if (alt?.path) links.push({ label: `Open ${alt.title}`, path: alt.path });
  }
  const altLine =
    alts.length > 0
      ? `\n\nAlso related: ${alts
          .slice(0, 3)
          .map((a) => a.title)
          .join(', ')}`
      : '';
  return {
    reply: guide.path
      ? `**${guide.title}**\n${guide.how}\n\nUse the link below to open it.${altLine}`
      : `**${guide.title}**\n${guide.how}${altLine}`,
    links,
    suggestions: [
      'I need breakdown history',
      'I need spare part consumption report',
      'Maintenance approval',
      'Help',
    ],
  };
}

async function opsSummaryReply(ctx) {
  const s = await getOpsSummary(ctx);
  const lines = [
    "Here's what needs attention in your tenant:",
    `• Open breakdowns: **${s.open_breakdowns}**`,
    `• Open / in-progress maintenance: **${s.open_maintenance}**`,
    `• Pending spare approvals: **${s.pending_spare_approvals}**`,
    `• Spare restock alerts: **${s.restock_alerts_open}**` +
      (s.restock_alerts_critical ? ` (${s.restock_alerts_critical} critical)` : ''),
    `• On-hand spare units: **${s.on_hand_units}**`,
    `• Issued (last 30 days): **${s.issued_last_30_days}**`,
  ];
  return {
    reply: lines.join('\n'),
    facts: s,
    links: [
      { label: 'Restock alerts', path: '/spare-part-management' },
      { label: 'Spare approvals', path: '/spare-part-approval' },
      { label: 'Report breakdown', path: '/report-breakdown' },
    ],
    suggestions: [
      'Which spares need restock?',
      'Ask Furnace last maintenance',
      'Where is demand forecast?',
    ],
  };
}

/**
 * Main chat turn.
 * @param {object} opts
 * @param {string} opts.message
 * @param {string} [opts.assetId]
 * @param {string} [opts.action] confirm_cm | cancel_cm | select_asset | select_branch | select_department | assign_dept_asset | cancel_dept_assign
 * @param {object} [opts.draft]
 * @param {string} [opts.pendingIntent] ask_asset | create_cm | dept_assign
 * @param {object} opts.userCtx
 */
async function handleChat(opts = {}) {
  const message = String(opts.message || '').trim();
  const action = opts.action || null;
  const userCtx = opts.userCtx || {};
  const lang = assistantLanguage.detectLang(message, opts.lang || userCtx.lang);
  const bridged = assistantLanguage.bridgeForIntent(message);
  const {
    userId,
    empIntId,
    orgId,
    branchId,
    hasSuperAccess,
  } = userCtx;

  const finish = (payload) =>
    assistantLanguage.localizePayload({ ...payload, lang }, lang);

  // --- Multi-step actions ---
  if (action === 'cancel_cm') {
    return finish({
      intent: 'cancel_cm',
      reply: 'Cancelled. No corrective maintenance was created.',
      suggestions: QUICK_SUGGESTIONS,
    });
  }

  if (action === 'confirm_cm') {
    if (!CM_ENABLED) return finish(cmDisabledReply());
    if (!opts.draft) {
      return finish({
        intent: 'create_cm',
        reply: 'Nothing to confirm — describe the maintenance issue again.',
        suggestions: ['Create maintenance for Furnace ASS084'],
      });
    }
    if (!opts.draft.user_reason || !opts.draft.atbrrc_id) {
      const asked = await voice.applyCmReason(opts.draft, { message: '' });
      return finish(cmDraftReply(asked));
    }
    const result = await voice.confirmCmCreate(opts.draft, { userId, empIntId, orgId });
    return finish({
      intent: 'create_cm',
      reply: result.spoken_reply || 'Corrective maintenance created.',
      result: {
        abr_id: result.abr_id,
        wfamsh_id: result.wfamsh_id || null,
        success: true,
      },
      links: [
        { label: 'Maintenance Approval', path: '/maintenance-approval' },
        { label: 'Report breakdown', path: '/report-breakdown' },
        opts.draft?.asset_id
          ? {
              label: `Open ${opts.draft.asset_name || opts.draft.asset_id}`,
              path: `/assets?glanceAssetId=${encodeURIComponent(opts.draft.asset_id)}`,
            }
          : null,
      ].filter(Boolean),
      suggestions: QUICK_SUGGESTIONS,
    });
  }

  const empAction = new Set([
    'select_employee',
    'assign_emp_asset',
    'unassign_emp_asset',
    'switch_employee',
    'cancel_emp_assign',
  ]);
  const empDraft = rioEmpAssign.isEmpAssignDraft(opts.draft);
  const sharedAssignAction = action === 'select_branch' || action === 'select_department';
  if (empAction.has(action) || empDraft || (sharedAssignAction && empDraft)) {
    let leaveWizard = false;
    if (empDraft && !empAction.has(action) && !sharedAssignAction && message) {
      const typed = normalizeText(message);
      const cancelish = /^(cancel|stop|abort)$/.test(typed);
      const manageReply =
        empDraft.step === 'manage' &&
        (/\bun[- ]?assign/i.test(message) ||
          /\bassign\b/i.test(message) ||
          /\bASS\d+\b/i.test(message) ||
          /\banother employee\b/i.test(message) ||
          /\bemployee\b/i.test(message));
      // Stay in the current branch and department. An unassign reply must not restart from branch selection.
      if (!cancelish && !manageReply) {
        const other = detectChatIntent(bridged || message);
        if (
          other.intent &&
          other.intent !== 'unknown' &&
          other.intent !== 'help' &&
          other.intent !== 'emp_assign' &&
          other.intent !== 'ack'
        ) {
          leaveWizard = true;
        }
      }
    }
    if (!leaveWizard) {
      return finish(
        await rioEmpAssign.handleEmpAssignTurn({
          message: bridged || message,
          rawMessage: message,
          action,
          draft: opts.draft,
          branchId: opts.choiceBranchId || opts.branch_id || null,
          deptId: opts.deptId || opts.dept_id || null,
          employeeId: opts.employeeId || opts.employee_id || null,
          empIntId: opts.empIntIdChoice || opts.emp_int_id || null,
          assetId: opts.assetId || null,
          assetAssignId: opts.assetAssignId || opts.asset_assign_id || null,
          orgId,
          userId,
          userBranchId: branchId,
          hasSuperAccess,
        }),
      );
    }
  }

  const deptAction = new Set([
    'select_branch',
    'select_department',
    'assign_dept_asset',
    'cancel_dept_assign',
  ]);
  const deptDraft = rioDeptAssign.isDeptAssignDraft(opts.draft);
  if (deptAction.has(action) || deptDraft) {
    // A new unrelated question leaves the wizard. A branch, department, or asset reply stays in it.
    let leaveWizard = false;
    if (deptDraft && !deptAction.has(action) && message) {
      const typed = normalizeText(message);
      const cancelish = /^(cancel|stop|abort)$/.test(typed);
      const restart = Boolean(rioDeptAssign.detectDeptAssignQuery(bridged || message));
      if (restart) {
        return finish(
          await rioDeptAssign.handleDeptAssignTurn({
            message: bridged || message,
            orgId,
            userId,
            userBranchId: branchId,
            hasSuperAccess,
          }),
        );
      }
      if (!cancelish && !restart) {
        const other = detectChatIntent(bridged || message);
        if (
          other.intent &&
          other.intent !== 'unknown' &&
          other.intent !== 'help' &&
          other.intent !== 'dept_assign' &&
          other.intent !== 'ack'
        ) {
          leaveWizard = true;
        }
      }
    }
    if (!leaveWizard) {
      return finish(
        await rioDeptAssign.handleDeptAssignTurn({
          message: bridged || message,
          action,
          draft: opts.draft,
          branchId: opts.choiceBranchId || opts.branch_id || null,
          deptId: opts.deptId || opts.dept_id || null,
          assetId: opts.assetId || null,
          orgId,
          userId,
          userBranchId: branchId,
          hasSuperAccess,
        }),
      );
    }
  }

  const cmAwaitingReason =
    opts.draft?.awaiting_reason ||
    opts.draft?.step === 'reason' ||
    opts.draft?.step === 'reason_code' ||
    action === 'select_cm_reason';
  if (cmAwaitingReason && (opts.pendingIntent === 'create_cm' || opts.draft?.source === 'rio_ai_assistant' || action === 'select_cm_reason')) {
    if (!CM_ENABLED) return finish(cmDisabledReply());
    if (/^(cancel|stop|abort)$/i.test(String(message || '').trim())) {
      return finish({
        intent: 'cancel_cm',
        reply: 'Cancelled. No corrective maintenance was created.',
        suggestions: QUICK_SUGGESTIONS,
      });
    }
    const applied = await voice.applyCmReason(opts.draft, {
      message: bridged || message,
      reasonId: opts.reasonId || null,
    });
    return finish(cmDraftReply(applied));
  }

  if (action === 'select_asset' && opts.assetId) {
    if (opts.pendingIntent === 'create_cm') {
      if (!CM_ENABLED) return finish(cmDisabledReply());
      const drafted = await voice.buildCmDraft({
        transcript: bridged || message || opts.draft?.description || 'Maintenance requested via RIO AI',
        assetId: opts.assetId,
        orgId,
        userId,
        empIntId,
      });
      drafted.request_text = message;
      return finish(cmDraftReply(drafted));
    }

    const ask = await voice.handleAsk({
      transcript: bridged || message || 'status',
      assetId: opts.assetId,
      orgId,
    });
    const picked = ask.asset || null;
    return finish({
      intent: 'ask_asset',
      reply: ask.spoken_reply,
      facts: ask.facts || null,
      asset: picked
        ? { asset_id: picked.asset_id, asset_name: picked.asset_name }
        : { asset_id: opts.assetId, asset_name: null },
      links: [
        {
          label: `Open ${picked?.asset_name || opts.assetId}`,
          path: `/assets?glanceAssetId=${encodeURIComponent(picked?.asset_id || opts.assetId)}`,
        },
      ],
      suggestions: [
        'What needs my attention?',
        'Ask Furnace status',
        'Where is asset health?',
      ],
    });
  }

  if (!message) {
    return finish({ intent: 'help', ...helpReply() });
  }

  const detected = detectChatIntent(bridged || message);

  if (detected.intent === 'spare_stock') {
    return finish({
      intent: 'spare_stock',
      ...(await spareStockReply(bridged || message, { orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'maintenance_done_list') {
    return finish({
      intent: 'maintenance_done_list',
      ...(await maintenanceDoneListReply(bridged || message, { orgId, branchId, hasSuperAccess }, detected)),
    });
  }

  if (detected.intent === 'maintenance_status_count') {
    return finish({
      intent: 'maintenance_status_count',
      ...(await maintenanceStatusCountReply(bridged || message, { orgId, branchId, hasSuperAccess }, detected)),
    });
  }

  if (detected.intent === 'emp_assign') {
    return finish(
      await rioEmpAssign.handleEmpAssignTurn({
        message: bridged || message,
        rawMessage: message,
        orgId,
        userId,
        userBranchId: branchId,
        hasSuperAccess,
      }),
    );
  }

  if (detected.intent === 'dept_assign') {
    return finish(
      await rioDeptAssign.handleDeptAssignTurn({
        message: bridged || message,
        orgId,
        userId,
        userBranchId: branchId,
        hasSuperAccess,
      }),
    );
  }

  if (detected.intent === 'employee_assignment') {
    return finish({
      intent: 'employee_assignment',
      ...(await rioAssetGlance.employeeAssignmentReply(bridged || message, { orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'decommissioned_assets') {
    return finish({
      intent: 'decommissioned_assets',
      ...(await rioAssetGlance.decommissionedAssetsReply({ orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'asset_dashboard') {
    return finish({
      intent: 'asset_dashboard',
      ...(await assetDashboardReply(bridged || message, { orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'spare_restock') {
    return finish({
      intent: 'spare_restock',
      ...(await spareRestockReply({ orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'spare_asset_map') {
    return finish({
      intent: 'spare_asset_map',
      ...(await spareAssetMapReply(message, { orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'production_running') {
    return finish({
      intent: 'production_running',
      ...(await productionRunningReply({ orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'low_production') {
    return finish({
      intent: 'low_production',
      ...(await lowProductionReply(bridged || message, { orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'production_maintenance') {
    return finish({
      intent: 'production_maintenance',
      ...(await productionMaintenanceReply({ orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'ack') {
    return finish({
      intent: 'ack',
      ...ackReply(detected.kind || 'ack'),
    });
  }

  if (detected.intent === 'help') {
    return finish({ intent: 'help', ...helpReply() });
  }

  if (detected.intent === 'navigate' && detected.guide) {
    return finish({ intent: 'navigate', ...navigateReply(detected.guide) });
  }

  if (detected.intent === 'ops_summary') {
    return finish({
      intent: 'ops_summary',
      ...(await opsSummaryReply({ orgId, branchId, hasSuperAccess })),
    });
  }

  if (detected.intent === 'ask_asset') {
    const ask = await voice.handleAsk({
      transcript: bridged || message,
      assetId: opts.assetId || null,
      orgId,
    });
    if (ask.needs_asset_choice) {
      return finish({
        intent: 'ask_asset',
        reply: ask.spoken_reply || ask.message,
        needs_asset_choice: true,
        candidates: ask.candidates || [],
        pending_intent: 'ask_asset',
        suggestions: (ask.candidates || []).slice(0, 3).map((c) => c.asset_name),
      });
    }
    return finish({
      intent: 'ask_asset',
      reply: ask.spoken_reply,
      facts: ask.facts || null,
      asset: ask.asset
        ? { asset_id: ask.asset.asset_id, asset_name: ask.asset.asset_name }
        : null,
      links: ask.asset?.asset_id
        ? [
            {
              label: `Open ${ask.asset.asset_name || ask.asset.asset_id}`,
              path: `/assets?glanceAssetId=${encodeURIComponent(ask.asset.asset_id)}`,
            },
          ]
        : [],
      suggestions: [
        'What needs my attention?',
        'Ask Furnace status',
        'Where is demand forecast?',
      ],
    });
  }

  if (detected.intent === 'create_cm') {
    if (!CM_ENABLED) return finish(cmDisabledReply());
    const drafted = await voice.buildCmDraft({
      transcript: bridged || message,
      assetId: opts.assetId || null,
      orgId,
      userId,
      empIntId,
    });
    drafted.request_text = message;
    return finish(cmDraftReply(drafted));
  }

  return finish({ intent: 'help', ...helpReply() });
}

module.exports = {
  handleChat,
  detectChatIntent,
  detectAssetDashboardQuery,
  detectMaintenanceStatusCountQuery,
  detectMaintenanceDoneListQuery,
  detectEmployeeAssignmentQuery: rioAssetGlance.detectEmployeeAssignmentQuery,
  detectDecommissionedQuery: rioAssetGlance.detectDecommissionedQuery,
  detectDeptAssignQuery: rioDeptAssign.detectDeptAssignQuery,
  detectEmpAssignQuery: rioEmpAssign.detectEmpAssignQuery,
  matchNavGuide,
  NAV_GUIDES,
  QUICK_SUGGESTIONS,
  CM_ENABLED,
};
