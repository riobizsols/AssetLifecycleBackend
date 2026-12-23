/**
 * RIO dashboard glances: employee assignment + decommissioned assets.
 * Used by rioAssistantService (rule-based chatbot).
 */
const { getDbFromContext } = require('../utils/dbContext');
const catalog = require('./rioModuleCatalog');

const LIST_LIMIT = 15;

function getDb() {
  return getDbFromContext();
}

function normalizeText(value) {
  return catalog.normalize(value);
}

const EMP_ASSIGN_STOP = new Set([
  'a',
  'an',
  'the',
  'of',
  'to',
  'for',
  'in',
  'on',
  'by',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'how',
  'many',
  'much',
  'what',
  'which',
  'who',
  'whom',
  'whose',
  'can',
  'you',
  'please',
  'tell',
  'me',
  'list',
  'lists',
  'listing',
  'show',
  'shows',
  'showing',
  'give',
  'get',
  'display',
  'fetch',
  'provide',
  'print',
  'out',
  'all',
  'those',
  'these',
  'them',
  'some',
  'any',
  'only',
  'just',
  'currently',
  'available',
  'need',
  'want',
  'would',
  'could',
  'should',
  'like',
  'count',
  'number',
  'total',
  'no',
  'nos',
  'qty',
  'quantity',
  'asset',
  'assets',
  'department',
  'departments',
  'dept',
  'depts',
  'branch',
  'branches',
  'assign',
  'assigned',
  'assignment',
  'assignments',
  'has',
  'have',
  'had',
  'employee',
  'employees',
  'person',
  'people',
  'user',
  'staff',
  'member',
  'does',
  'do',
  'did',
  'with',
  'from',
  'and',
  'or',
  'about',
  'regarding',
  'then',
  'also',
  'tthe',
  'teh',
  'th',
]);

function cleanNameTokens(text) {
  return String(text || '')
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9_-]/gi, ''))
    .filter((w) => w && !EMP_ASSIGN_STOP.has(w.toLowerCase()) && !/^\d+$/.test(w))
    .join(' ')
    .trim();
}

function extractEmployeeNameHint(message) {
  const t = normalizeText(message);
  if (!t) return '';

  const patterns = [
    /\bassigned\s+to\s+(.+?)(?:\?|$)/i,
    /\b(?:for|about)\s+(.+?)\s+(?:has|have|was|were|is|are|does)\s+(?:been\s+)?assigned/i,
    /\b(?:assets?|departments?|depts?|branch(?:es)?)\s+(?:has|have|was|were|is|are|does)\s+(.+?)\s+(?:been\s+)?assigned/i,
    /\b(?:the\s+)?(.+?)\s+(?:has|have|was|were|is|are|does)\s+(?:been\s+)?assigned/i,
    /\b(?:assets?|departments?|depts?|branch(?:es)?)(?:\s+\w+){0,4}\s+(?:for|of|under|to)\s+(.+?)(?:\?|$)/i,
    /\b(?:how many|how|count|number of|no of)\s+(?:assets?|departments?|depts?|branch(?:es)?)(?:\s+\w+){0,3}\s+(.+?)(?:\s+(?:has|have|does|assigned)|\?|$)/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m && m[1]) {
      const cleaned = cleanNameTokens(m[1]);
      if (cleaned.length >= 2) return cleaned;
    }
  }

  return cleanNameTokens(t);
}

/** True when the ask is about a named person — not a generic assigned/unassigned list. */
function hasPersonAssignmentPhrasing(t) {
  const scopeWord = /\b(assets?|departments?|depts?|branch(?:es)?)\b/.test(t);
  return (
    /\b(has|have|was|were|is|are|does)\s+(?:been\s+)?assigned\b/.test(t) ||
    /\bassigned\s+to\s+[a-z0-9]/i.test(t) ||
    /\b(assets?|departments?|depts?|branch(?:es)?)\s+(?:for|of|under)\s+[a-z0-9]/i.test(t) ||
    (/\b(employee|staff|member)\b/.test(t) && /\bassigned\b/.test(t)) ||
    // "how many / how branch … gokul … assigned"
    (scopeWord && /\bassigned\b/.test(t) && cleanNameTokens(t).length >= 2)
  );
}

/**
 * Person-centric assignment asks — tolerant of grammar / spelling noise.
 * Does NOT match generic "list out the assigned assets".
 */
function detectEmployeeAssignmentQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;
  if (!/\bassigned\b/.test(t)) return null;
  if (/\b(un[- ]?assigned|not assigned)\b/.test(t)) return null;
  if (/\b(spare|production|restock|under maintenance|low production|machines? running)\b/.test(t)) {
    return null;
  }

  // Generic fleet lists ("list assigned assets") — no person name signal
  const genericListOnly =
    /\b(list|show|display|give|get)\b/.test(t) &&
    /\b(assigned|unassigned)\b/.test(t) &&
    !/\b(has|have|was|were|been|to)\b/.test(t) &&
    cleanNameTokens(t).length < 2;
  if (genericListOnly) return null;

  if (!hasPersonAssignmentPhrasing(t)) return null;

  const nameHint = extractEmployeeNameHint(message);
  if (!nameHint || nameHint.length < 2) return null;
  if (
    /^(organisation|organization|org|branch|branches|company|department|departments|out|all)$/i.test(
      nameHint,
    )
  ) {
    return null;
  }
  if (!/[a-z]/i.test(nameHint)) return null;

  // Single leftover filler word is not a person (allow compact names like gokulraj)
  if (!/\s/.test(nameHint) && nameHint.length <= 3) return null;

  const mentionsAssets = /\b(assets?)\b/.test(t);
  const mentionsDepts = /\b(departments?|depts?)\b/.test(t);
  const mentionsBranches = /\b(branch(?:es)?)\b/.test(t);
  let assets = true;
  let departments = true;
  let branches = false;

  if (mentionsBranches && !mentionsAssets && !mentionsDepts) {
    assets = false;
    departments = false;
    branches = true;
  } else if (mentionsAssets && !mentionsDepts && !mentionsBranches) {
    assets = true;
    departments = false;
    branches = false;
  } else if (mentionsDepts && !mentionsAssets && !mentionsBranches) {
    assets = false;
    departments = true;
    branches = false;
  } else if (mentionsAssets || mentionsDepts || mentionsBranches) {
    assets = mentionsAssets || (!mentionsDepts && !mentionsBranches);
    departments = mentionsDepts;
    branches = mentionsBranches;
  }

  return {
    intent: 'employee_assignment',
    confidence: 0.94,
    nameHint,
    facets: { assets, departments, branches, list: true },
  };
}

function detectDecommissionedQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;
  if (!/\b(decommissioned|decommission|scrapped|scrap(?:ped)?)\b/.test(t)) return null;
  if (/\b(spare|production|restock|under maintenance)\b/.test(t)) return null;
  if (
    /\b(report|screen|page|menu|open|go to|where is|how do i)\b/.test(t) &&
    !/\b(how many|count|list|show|which|total|what are|what is|display)\b/.test(t)
  ) {
    return null;
  }
  // "what are the decommissioned assets" / "which assets are scrapped" / bare count
  if (!/\b(assets?|decommissioned|decommission|scrapped|scrap)\b/.test(t)) return null;

  const wantsCount = /\b(how many|count|number of|total|no of)\b/.test(t);
  const wantsList =
    /\b(what|which|list|show|display|give|tell|name|names|details)\b/.test(t) || !wantsCount;

  return {
    intent: 'decommissioned_assets',
    confidence: 0.93,
    facets: { list: wantsList || true, count: wantsCount },
  };
}

function compactName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Fuzzy employee lookup: spaces optional ("gokulraj" → "Gokul Raj"),
 * partial tokens, employee_id, and first+last without spaces.
 */
async function findEmployeesByName({ orgId, nameHint, limit = 8 }) {
  const db = getDb();
  const raw = String(nameHint || '').trim();
  const tokens = raw
    .toLowerCase()
    .split(/\s+/)
    .map((x) => x.replace(/[^a-z0-9_-]/gi, '').trim())
    .filter(Boolean)
    .slice(0, 5);
  const compactHint = compactName(raw);
  if (!tokens.length && !compactHint) return [];

  const params = [orgId];
  const orGroups = [];

  // Space-insensitive full hint: "gokulraj" matches "Gokul Raj"
  if (compactHint.length >= 3) {
    params.push(`%${compactHint}%`);
    const i = params.length;
    orGroups.push(
      `(REPLACE(LOWER(COALESCE(e.name, '')), ' ', '') LIKE $${i}
        OR REPLACE(LOWER(COALESCE(e.full_name, '')), ' ', '') LIKE $${i}
        OR REPLACE(LOWER(COALESCE(e.first_name, '') || COALESCE(e.last_name, '')), ' ', '') LIKE $${i}
        OR REPLACE(LOWER(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')), ' ', '') LIKE $${i}
        OR LOWER(COALESCE(e.employee_id, '')) LIKE $${i}
        OR LOWER(COALESCE(e.emp_int_id, '')) LIKE $${i})`,
    );
  }

  // Spaced tokens all required — "gokul raj"
  const tokenAnd = [];
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    params.push(`%${tok}%`);
    const i = params.length;
    tokenAnd.push(
      `(LOWER(COALESCE(e.name, '')) LIKE $${i}
        OR LOWER(COALESCE(e.full_name, '')) LIKE $${i}
        OR LOWER(COALESCE(e.first_name, '') || ' ' || COALESCE(e.last_name, '')) LIKE $${i}
        OR LOWER(COALESCE(e.first_name, '')) LIKE $${i}
        OR LOWER(COALESCE(e.last_name, '')) LIKE $${i}
        OR REPLACE(LOWER(COALESCE(e.name, '')), ' ', '') LIKE $${i}
        OR REPLACE(LOWER(COALESCE(e.full_name, '')), ' ', '') LIKE $${i}
        OR LOWER(COALESCE(e.employee_id, '')) LIKE $${i})`,
    );
  }
  if (tokenAnd.length) orGroups.push(`(${tokenAnd.join(' AND ')})`);

  if (!orGroups.length) return [];

  const { rows } = await db.query(
    `
    SELECT e.emp_int_id, e.employee_id, e.name, e.full_name, e.first_name, e.last_name,
           e.dept_id, d.text AS dept_name
      FROM "tblEmployees" e
      LEFT JOIN "tblDepartments" d ON d.dept_id = e.dept_id
     WHERE e.org_id = $1
       AND COALESCE(e.int_status, 1) = 1
       AND (${orGroups.join(' OR ')})
     ORDER BY e.name ASC
     LIMIT 40
    `,
    params,
  );

  const scoreEmployee = (e) => {
    const compact =
      compactName(e.full_name) ||
      compactName(e.name) ||
      compactName(`${e.first_name || ''}${e.last_name || ''}`);
    let score = 0;
    if (compactHint && compact === compactHint) score += 100;
    else if (compactHint && compact.includes(compactHint)) score += 80;
    else if (compactHint && compactHint.includes(compact) && compact.length >= 4) score += 50;
    else if (compactHint && compact.length >= 4) {
      // Typing/voice near-miss on compacted name (gokulraaj ≈ gokulraj)
      const d = catalog.editDistance(compactHint, compact);
      const maxD = Math.max(1, Math.floor(compactHint.length / 5));
      if (d > 0 && d <= Math.min(3, maxD + 1)) score += 70 - d * 10;
    }
    for (const tok of tokens) {
      if (compact.includes(tok)) score += 15;
      if (String(e.name || '')
        .toLowerCase()
        .includes(tok))
        score += 10;
    }
    if (String(e.employee_id || '').toLowerCase() === raw.toLowerCase()) score += 120;
    return { e, score, compact };
  };

  let scored = rows
    .map(scoreEmployee)
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || String(a.e.name).localeCompare(String(b.e.name)));

  // Fallback: scan org employees when LIKE missed (odd spacing / soft typos)
  if (!scored.length && compactHint.length >= 4) {
    const { rows: allEmp } = await db.query(
      `
      SELECT e.emp_int_id, e.employee_id, e.name, e.full_name, e.first_name, e.last_name,
             e.dept_id, d.text AS dept_name
        FROM "tblEmployees" e
        LEFT JOIN "tblDepartments" d ON d.dept_id = e.dept_id
       WHERE e.org_id = $1
         AND COALESCE(e.int_status, 1) = 1
       ORDER BY e.name ASC
       LIMIT 400
      `,
      [orgId],
    );
    scored = allEmp
      .map(scoreEmployee)
      .filter((x) => x.score >= 50)
      .sort((a, b) => b.score - a.score || String(a.e.name).localeCompare(String(b.e.name)));
  }

  const ranked = scored.length ? scored.map((x) => x.e) : rows;
  return ranked.slice(0, Math.max(1, Math.min(20, limit)));
}

async function getEmployeeAssignmentGlance({ orgId, emp, facets }) {
  const db = getDb();
  const f = facets || { assets: true, departments: true, branches: false, list: true };
  const empIntId = emp.emp_int_id;
  const homeDeptId = emp.dept_id || null;

  // Resolve employee home branch if present
  let homeBranchId = emp.branch_id || null;
  let homeBranchName = emp.branch_name || null;
  if (!homeBranchId || !homeBranchName) {
    const br = await db
      .query(
        `
        SELECT e.branch_id, b.text AS branch_name
          FROM "tblEmployees" e
          LEFT JOIN "tblBranches" b ON b.branch_id = e.branch_id
         WHERE e.emp_int_id = $1
         LIMIT 1
        `,
        [empIntId],
      )
      .catch(() => ({ rows: [] }));
    homeBranchId = homeBranchId || br.rows[0]?.branch_id || null;
    homeBranchName = homeBranchName || br.rows[0]?.branch_name || null;
  }

  const assetsRes = await db.query(
    `
    SELECT DISTINCT ON (a.asset_id)
           a.asset_id,
           a.text AS asset_name,
           a.serial_number,
           a.branch_id,
           COALESCE(b.text, bb.text) AS branch_name,
           aa.dept_id,
           d.text AS dept_name,
           CASE
             WHEN aa.employee_int_id = $1 THEN 'employee'
             ELSE 'department'
           END AS assign_scope
      FROM "tblAssetAssignments" aa
      JOIN "tblAssets" a ON a.asset_id = aa.asset_id
      LEFT JOIN "tblDepartments" d ON d.dept_id = aa.dept_id
      LEFT JOIN "tblBranches" b ON b.branch_id = a.branch_id
      LEFT JOIN "tblBranches" bb ON bb.branch_id = aa.branch_id
     WHERE aa.org_id = $2
       AND aa.action = 'A'
       AND aa.latest_assignment_flag = true
       AND (
         aa.employee_int_id = $1
         OR (
           (aa.employee_int_id IS NULL OR TRIM(COALESCE(aa.employee_int_id, '')) = '')
           AND $3::text IS NOT NULL
           AND aa.dept_id = $3
         )
       )
     ORDER BY a.asset_id, a.text ASC
    `,
    [empIntId, orgId, homeDeptId],
  );

  const assets = assetsRes.rows;
  const directCount = assets.filter((a) => a.assign_scope === 'employee').length;
  const deptPoolCount = assets.filter((a) => a.assign_scope === 'department').length;

  const deptsMap = new Map();
  const branchesMap = new Map();
  for (const a of assets) {
    if (a.dept_id) {
      const cur = deptsMap.get(a.dept_id) || {
        dept_id: a.dept_id,
        dept_name: a.dept_name || a.dept_id,
        asset_count: 0,
      };
      cur.asset_count += 1;
      deptsMap.set(a.dept_id, cur);
    }
    const bid = a.branch_id || null;
    const bname = a.branch_name || bid;
    if (bid || bname) {
      const key = bid || bname;
      const cur = branchesMap.get(key) || {
        branch_id: bid,
        branch_name: bname,
        asset_count: 0,
      };
      cur.asset_count += 1;
      branchesMap.set(key, cur);
    }
  }
  if (homeDeptId && !deptsMap.has(homeDeptId)) {
    deptsMap.set(homeDeptId, {
      dept_id: homeDeptId,
      dept_name: emp.dept_name || homeDeptId,
      asset_count: 0,
    });
  }
  if (homeBranchId && !branchesMap.has(homeBranchId)) {
    branchesMap.set(homeBranchId, {
      branch_id: homeBranchId,
      branch_name: homeBranchName || homeBranchId,
      asset_count: 0,
    });
  }
  const departments = [...deptsMap.values()].sort((a, b) =>
    String(a.dept_name).localeCompare(String(b.dept_name)),
  );
  const branches = [...branchesMap.values()].sort((a, b) =>
    String(a.branch_name).localeCompare(String(b.branch_name)),
  );

  return {
    employee: {
      emp_int_id: emp.emp_int_id,
      employee_id: emp.employee_id,
      name: emp.full_name || emp.name,
      dept_id: homeDeptId,
      dept_name: emp.dept_name || null,
      branch_id: homeBranchId,
      branch_name: homeBranchName,
    },
    asset_count: assets.length,
    direct_count: directCount,
    dept_pool_count: deptPoolCount,
    department_count: departments.length,
    branch_count: branches.length,
    assets: f.list && f.assets !== false ? assets.slice(0, LIST_LIMIT) : [],
    assets_total: assets.length,
    departments,
    branches,
    facets: f,
  };
}

async function employeeAssignmentReply(message, ctx) {
  const detected = detectEmployeeAssignmentQuery(message) || {};
  const nameHint = detected.nameHint || extractEmployeeNameHint(message);
  const facets = detected.facets || { assets: true, departments: true, list: true };

  const matches = await findEmployeesByName({ orgId: ctx.orgId, nameHint, limit: 8 });
  if (!matches.length) {
    return {
      reply: `I could not find an employee matching **${nameHint}**. Try the full name (e.g. Gokul Raj) or employee ID.`,
      facts: { nameHint, matches: [] },
      links: [{ label: 'Asset Assignment', path: '/asset-assignment' }],
      suggestions: [
        'How many assets has Gokul Raj been assigned?',
        'List unassigned assets',
        'How many decommissioned assets?',
      ],
    };
  }

  if (matches.length > 1) {
    const lines = [
      `I found **${matches.length}** employees matching **${nameHint}**. Who did you mean?`,
      '',
    ];
    matches.forEach((e, i) => {
      lines.push(
        `${i + 1}. **${e.full_name || e.name}** (${e.employee_id || e.emp_int_id})` +
          (e.dept_name ? ` · ${e.dept_name}` : ''),
      );
    });
    return {
      reply: lines.join('\n'),
      facts: { nameHint, matches },
      needs_employee_choice: true,
      candidates: matches.map((e) => ({
        emp_int_id: e.emp_int_id,
        employee_id: e.employee_id,
        name: e.full_name || e.name,
        dept_name: e.dept_name,
      })),
      links: [{ label: 'Asset Assignment', path: '/asset-assignment' }],
      suggestions: matches
        .slice(0, 3)
        .map((e) => `How many assets has ${e.full_name || e.name} been assigned?`),
    };
  }

  const data = await getEmployeeAssignmentGlance({
    orgId: ctx.orgId,
    emp: matches[0],
    facets,
  });
  const empName = data.employee.name;
  const lines = [`**${empName}** (${data.employee.employee_id || data.employee.emp_int_id})`];
  if (data.employee.branch_name) {
    lines.push(`Home branch: **${data.employee.branch_name}**`);
  }
  if (data.employee.dept_name) {
    lines.push(`Home department: **${data.employee.dept_name}**`);
  }

  if (facets.branches) {
    lines.push('');
    lines.push(`**Branches linked:** **${data.branch_count}**`);
    if (data.branches.length) {
      data.branches.forEach((b, i) => {
        lines.push(
          `${i + 1}. **${b.branch_name}**` +
            (b.branch_id ? ` (${b.branch_id})` : '') +
            ` — **${b.asset_count}** asset${b.asset_count === 1 ? '' : 's'}`,
        );
      });
    } else {
      lines.push('No branch linked from assignments.');
    }
  }

  if (facets.assets) {
    lines.push('');
    const split =
      data.direct_count || data.dept_pool_count
        ? ` (direct **${data.direct_count}** · via department **${data.dept_pool_count}**)`
        : '';
    lines.push(`**Assets assigned:** **${data.asset_count}**${split}`);
    if (facets.list && data.assets.length) {
      data.assets.forEach((a, i) => {
        lines.push(
          `${i + 1}. **${a.asset_id}** — ${a.asset_name}` +
            (a.serial_number ? ` · ${a.serial_number}` : '') +
            (a.branch_name || a.dept_name
              ? ` (${[a.branch_name, a.dept_name].filter(Boolean).join(' · ')})`
              : '') +
            (a.assign_scope === 'department' ? ' · dept pool' : ''),
        );
      });
      if (data.assets_total > data.assets.length) {
        lines.push(`…and **${data.assets_total - data.assets.length}** more.`);
      }
    } else if (facets.list && !data.assets.length) {
      lines.push('No assets currently assigned to this employee (or their department pool).');
    }
  }

  if (facets.departments) {
    lines.push('');
    lines.push(`**Departments linked:** **${data.department_count}**`);
    data.departments.forEach((d, i) => {
      lines.push(
        `${i + 1}. **${d.dept_name}** (${d.dept_id}) — **${d.asset_count}** asset${
          d.asset_count === 1 ? '' : 's'
        }`,
      );
    });
  }

  return {
    reply: lines.join('\n'),
    facts: data,
    links: [
      { label: 'Asset Assignment', path: '/asset-assignment' },
      { label: 'Assets', path: '/assets' },
      { label: 'Dashboard', path: '/dashboard' },
    ],
    suggestions: [
      'How many decommissioned assets?',
      'List unassigned assets',
      'Total assets by organisation, branch and department',
    ],
  };
}

function branchFilter({ branchId, hasSuperAccess }) {
  if (hasSuperAccess || !branchId) return { sql: '', params: [] };
  return { sql: ' AND a.branch_id = $2', params: [branchId] };
}

async function getDecommissionedGlance({ orgId, branchId, hasSuperAccess }) {
  const db = getDb();
  const br = branchFilter({ branchId, hasSuperAccess });
  const params = [orgId, ...br.params];

  // Same definition as Dashboard → Decommissioned:
  // current_status Decommissioned / SCRAPPED, or a scrap record exists.
  const countRes = await db.query(
    `
    SELECT COUNT(DISTINCT a.asset_id)::int AS n
      FROM "tblAssets" a
      LEFT JOIN "tblAssetScrapDet" asd ON a.asset_id = asd.asset_id
     WHERE a.org_id = $1
       AND (
         UPPER(COALESCE(a.current_status, '')) IN ('DECOMMISSIONED', 'SCRAPPED')
         OR asd.asd_id IS NOT NULL
       )
       ${br.sql}
    `,
    params,
  );
  const count = countRes.rows[0]?.n || 0;

  const listRes = await db.query(
    `
    SELECT a.asset_id,
           a.text AS asset_name,
           a.serial_number,
           a.current_status,
           b.text AS branch_name,
           scrap.asd_id IS NOT NULL AS has_scrap_record,
           scrap.scrapped_date,
           scrap.notes AS scrap_notes
      FROM "tblAssets" a
      LEFT JOIN "tblBranches" b ON a.branch_id = b.branch_id
      LEFT JOIN LATERAL (
        SELECT asd.asd_id, asd.scrapped_date, asd.notes
          FROM "tblAssetScrapDet" asd
         WHERE asd.asset_id = a.asset_id
         ORDER BY asd.scrapped_date DESC NULLS LAST
         LIMIT 1
      ) scrap ON true
     WHERE a.org_id = $1
       AND (
         UPPER(COALESCE(a.current_status, '')) IN ('DECOMMISSIONED', 'SCRAPPED')
         OR scrap.asd_id IS NOT NULL
       )
       ${br.sql}
     ORDER BY a.text ASC, a.asset_id ASC
    `,
    params,
  );

  return {
    count,
    rows: listRes.rows,
  };
}

async function decommissionedAssetsReply(ctx) {
  const data = await getDecommissionedGlance({
    orgId: ctx.orgId,
    branchId: ctx.branchId,
    hasSuperAccess: ctx.hasSuperAccess,
  });

  if (!data.count) {
    return {
      reply: 'There are **0** decommissioned / scrapped assets in scope.',
      facts: { count: 0, rows: [] },
      links: [
        { label: 'Dashboard', path: '/dashboard' },
        { label: 'Assets', path: '/assets' },
      ],
      suggestions: [
        'List unassigned assets',
        'Total assets by organisation, branch and department',
        'What needs my attention?',
      ],
    };
  }

  const lines = [
    `**Decommissioned assets:** **${data.count}** (same as Dashboard)`,
    '',
  ];
  data.rows.forEach((a, i) => {
    const status = a.current_status || '';
    const scrapBit =
      a.has_scrap_record && !/scrap|decommission/i.test(status)
        ? 'scrap record'
        : status;
    let when = '';
    if (a.scrapped_date) {
      const d = a.scrapped_date instanceof Date ? a.scrapped_date : new Date(a.scrapped_date);
      if (!Number.isNaN(d.getTime())) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        when = ` · ${y}-${m}-${day}`;
      }
    }
    lines.push(
      `${i + 1}. **${a.asset_id}** — ${a.asset_name}` +
        (a.serial_number ? ` · ${a.serial_number}` : '') +
        (scrapBit ? ` · ${scrapBit}` : '') +
        when +
        (a.branch_name ? ` (${a.branch_name})` : ''),
    );
  });
  if (data.count !== data.rows.length) {
    lines.push(
      `Note: listed **${data.rows.length}** of **${data.count}** matching assets.`,
    );
  }

  return {
    reply: lines.join('\n'),
    facts: { count: data.count, rows: data.rows },
    links: [
      { label: 'Dashboard', path: '/dashboard' },
      { label: 'Assets', path: '/assets' },
    ],
    suggestions: [
      'List unassigned assets',
      'How many assets has Gokul Raj been assigned?',
      'Total assets by organisation, branch and department',
    ],
  };
}

module.exports = {
  detectEmployeeAssignmentQuery,
  detectDecommissionedQuery,
  extractEmployeeNameHint,
  findEmployeesByName,
  getEmployeeAssignmentGlance,
  employeeAssignmentReply,
  getDecommissionedGlance,
  decommissionedAssetsReply,
};
