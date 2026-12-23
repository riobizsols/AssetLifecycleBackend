/**
 * Department assignment wizard for RIO AI chat.
 * Branch buttons → department buttons → Assign buttons, then write tblAssetAssignments.
 */
const { getDbFromContext } = require('../utils/dbContext');
const catalog = require('./rioModuleCatalog');
const rioAssetGlance = require('./rioAssetGlanceService');
const assignmentCache = require('../utils/assignmentCache');
const assetAssignmentModel = require('../models/assetAssignmentModel');

const CHOICE_LIMIT = 15;

function getDb() {
  return getDbFromContext();
}

function normalizeText(value) {
  return catalog.normalize(value);
}

function compact(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Start department assignment from chat.
 * Ignores status questions such as "list assigned assets" or "how many assets has X been assigned".
 */
function detectDeptAssignQuery(message) {
  const t = normalizeText(message);
  if (!t) return null;
  if (rioAssetGlance.detectEmployeeAssignmentQuery(message)) return null;
  if (rioAssetGlance.detectDecommissionedQuery(message)) return null;

  // "open department assignment" still means the screen, not the chat wizard.
  if (
    /\b(open|go to|where is|take me|navigate|screen|page|menu)\b/.test(t) &&
    !/\b(want to assign|assign an|assign asset|assign the)\b/.test(t)
  ) {
    return null;
  }

  // Past-tense / list questions are retrieval, not the assign wizard.
  if (/\b(assigned|unassigned)\b/.test(t) && !/\bassign\b/.test(t) && !/\bassignment\b/.test(t)) {
    return null;
  }
  if (
    /\b(how many|count|total|list|listing|which|show)\b/.test(t) &&
    /\b(assigned|unassigned)\b/.test(t)
  ) {
    return null;
  }
  if (/\b(spare|spares|restock|production|maintenance|breakdown)\b/.test(t)) return null;

  // Employee assignment has its own chat wizard.
  if (/\b(employee|employees|staff|member|members)\b/.test(t)) {
    return null;
  }

  const wantsAssign =
    /\bassign\b/.test(t) ||
    /\bassignment\b/.test(t) ||
    /\bi (want|would like|need) to assign\b/.test(t);

  if (!wantsAssign) return null;

  if (
    /\b(department assignment|assign department|assign to department)\b/.test(t) ||
    (/\bassign\b/.test(t) && /\b(asset|assets|department|departments|dept|branch|branches)\b/.test(t)) ||
    /\bi (want|would like|need) to assign\b/.test(t) ||
    t === 'assign' ||
    t === 'assignment' ||
    t === 'assign asset' ||
    t === 'assign assets'
  ) {
    return { intent: 'dept_assign', confidence: 0.93 };
  }

  return null;
}

function isDeptAssignDraft(draft) {
  return Boolean(draft && draft.source === 'dept_assign');
}

function isCancelMessage(message) {
  const t = normalizeText(message);
  return /^(cancel|stop|abort|never mind|nevermind)$/.test(t);
}

function branchScope({ branchId, hasSuperAccess }) {
  if (hasSuperAccess || !branchId) return { sql: '', params: [] };
  return { sql: ' AND b.branch_id = $2', params: [branchId] };
}

async function listBranches(orgId, userCtx) {
  const db = getDb();
  const scope = branchScope(userCtx || {});
  const { rows } = await db.query(
    `
    SELECT b.branch_id, b.text
      FROM "tblBranches" b
     WHERE b.org_id = $1
       AND COALESCE(b.int_status, 1) = 1
       ${scope.sql}
     ORDER BY b.text
    `,
    [orgId, ...scope.params],
  );
  return rows.map((r) => ({
    branch_id: r.branch_id,
    name: r.text || r.branch_id,
  }));
}

async function listDepartments(orgId, branchId) {
  const db = getDb();
  const mapped = await db.query(
    `
    SELECT DISTINCT d.dept_id, d.text, bd.branch_id
      FROM "tblDepartments" d
      INNER JOIN "tblBR_DEPT" bd ON bd.dept_id = d.dept_id AND COALESCE(bd.int_status, 1) = 1
     WHERE COALESCE(d.int_status, 1) = 1
       AND bd.branch_id = $1
       AND d.org_id = $2
     ORDER BY d.text
    `,
    [branchId, orgId],
  );
  let rows = mapped.rows;
  if (!rows.length) {
    const fallback = await db.query(
      `
      SELECT d.dept_id, d.text, d.branch_id
        FROM "tblDepartments" d
       WHERE COALESCE(d.int_status, 1) = 1
         AND d.org_id = $1
         AND d.branch_id = $2
       ORDER BY d.text
      `,
      [orgId, branchId],
    );
    rows = fallback.rows;
  }
  return rows.map((r) => ({
    dept_id: r.dept_id,
    name: r.text || r.dept_id,
    branch_id: r.branch_id || branchId,
  }));
}

async function listAssignableAssets(orgId, branchId) {
  const db = getDb();
  const { rows } = await db.query(
    `
    SELECT a.asset_id,
           a.text AS asset_name,
           a.description,
           a.branch_id,
           a.org_id,
           at.text AS asset_type_name,
           at.assignment_type
      FROM "tblAssets" a
      LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
     WHERE a.org_id = $1
       AND a.branch_id = $2
       AND a.current_status = 'Active'
       AND LOWER(COALESCE(at.assignment_type, '')) = 'department'
       AND a.asset_id NOT IN (
         SELECT DISTINCT aa.asset_id
           FROM "tblAssetAssignments" aa
          WHERE aa.action = 'A'
            AND aa.latest_assignment_flag = true
       )
     ORDER BY a.text, a.asset_id
    `,
    [orgId, branchId],
  );
  return rows;
}

function scoreName(query, name, id) {
  const q = compact(query);
  const n = compact(name);
  const i = compact(id);
  if (!q) return 0;
  if (q === n || q === i) return 100;
  if (n.startsWith(q) || q.startsWith(n)) return 80;
  if (n.includes(q) || q.includes(n)) return 60;
  // token overlap
  const tokens = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);
  const hay = `${String(name || '').toLowerCase()} ${String(id || '').toLowerCase()}`;
  const hits = tokens.filter((w) => hay.includes(w)).length;
  if (tokens.length && hits === tokens.length) return 55;
  if (hits) return 30 + hits;
  return 0;
}

function bestMatch(query, rows, nameKey, idKey) {
  let best = null;
  let bestScore = 0;
  for (const row of rows) {
    const score = scoreName(query, row[nameKey], row[idKey]);
    if (score > bestScore) {
      bestScore = score;
      best = row;
    }
  }
  return bestScore >= 55 ? best : null;
}

function branchChoices(branches) {
  return branches.map((b) => ({
    kind: 'branch',
    id: b.branch_id,
    label: b.name,
    action: 'select_branch',
  }));
}

function departmentChoices(departments) {
  return departments.map((d) => ({
    kind: 'department',
    id: d.dept_id,
    label: d.name,
    action: 'select_department',
  }));
}

function assetChoices(assets) {
  return assets.slice(0, CHOICE_LIMIT).map((a) => ({
    kind: 'asset',
    id: a.asset_id,
    label: `${a.asset_id} — ${a.asset_name || a.asset_id}`,
    action: 'assign_dept_asset',
    button: 'Assign',
    asset_name: a.asset_name,
    asset_type_name: a.asset_type_name || null,
  }));
}

function cancelReply(draft) {
  const dept = String(draft?.dept_name || '').trim();
  const reply = dept
    ? `Thanks for the ${dept} department assignment.`
    : 'Thanks for the department assignment.';
  return {
    intent: 'dept_assign',
    reply,
    draft: null,
    pending_intent: null,
    choices: [],
    facts: { cancelled: true, dept_name: dept || null, assignment: 'department' },
    suggestions: ['Assign an asset to a department', 'List unassigned assets'],
  };
}

async function startWizard(orgId, userCtx) {
  const branches = await listBranches(orgId, userCtx);
  if (!branches.length) {
    return {
      intent: 'dept_assign',
      reply: 'No branches are available for department assignment.',
      choices: [],
      suggestions: ['List unassigned assets'],
    };
  }
  return {
    intent: 'dept_assign',
    reply:
      '**Department assignment**\nSelect a **branch**. Then I will show the departments for that branch, and Assign buttons for assets you can place there.',
    choices: branchChoices(branches),
    choice_prompt: 'Select branch',
    draft: { source: 'dept_assign', step: 'branch' },
    pending_intent: 'dept_assign',
    facts: { step: 'branch', branches },
    suggestions: ['Cancel'],
  };
}

async function afterBranch(orgId, branch, userCtx) {
  const departments = await listDepartments(orgId, branch.branch_id);
  if (!departments.length) {
    const restart = await startWizard(orgId, userCtx);
    return {
      ...restart,
      reply: `**${branch.name}** has no departments mapped. Select another branch.`,
    };
  }
  return {
    intent: 'dept_assign',
    reply: `Branch: **${branch.name}**\nSelect a **department**.`,
    choices: departmentChoices(departments),
    choice_prompt: 'Select department',
    draft: {
      source: 'dept_assign',
      step: 'department',
      branch_id: branch.branch_id,
      branch_name: branch.name,
    },
    pending_intent: 'dept_assign',
    facts: { step: 'department', branch, departments },
    suggestions: ['Cancel'],
  };
}

async function afterDepartment(orgId, draft, department) {
  const assets = await listAssignableAssets(orgId, draft.branch_id);
  const nextDraft = {
    source: 'dept_assign',
    step: 'asset',
    branch_id: draft.branch_id,
    branch_name: draft.branch_name,
    dept_id: department.dept_id,
    dept_name: department.name,
  };
  if (!assets.length) {
    return {
      intent: 'dept_assign',
      reply: `Department: **${department.name}** (${draft.branch_name})\nNo unassigned department-type assets are available on this branch.`,
      choices: [],
      draft: nextDraft,
      pending_intent: 'dept_assign',
      facts: { step: 'asset', branch_name: draft.branch_name, department, assets: [] },
      suggestions: ['Assign an asset to a department', 'Cancel'],
    };
  }
  const extra =
    assets.length > CHOICE_LIMIT
      ? `\nShowing ${CHOICE_LIMIT} of ${assets.length}. Type an asset id to assign another.`
      : '';
  return {
    intent: 'dept_assign',
    reply:
      `Department: **${department.name}** · Branch: **${draft.branch_name}**\n` +
      `Tap **Assign** on an asset to assign it to this department.${extra}`,
    choices: assetChoices(assets),
    choice_prompt: 'Assign asset',
    draft: nextDraft,
    pending_intent: 'dept_assign',
    facts: {
      step: 'asset',
      branch_name: draft.branch_name,
      department,
      assets: assets.slice(0, CHOICE_LIMIT),
      asset_count: assets.length,
    },
    suggestions: ['Cancel'],
  };
}

async function assignAsset({ orgId, userId, draft, assetId }) {
  const db = getDb();
  if (!draft?.dept_id || !draft?.branch_id) {
    return {
      intent: 'dept_assign',
      reply: 'Select a branch and a department before assigning an asset.',
      ...(await startWizard(orgId, {})),
    };
  }

  const departments = await listDepartments(orgId, draft.branch_id);
  const department = departments.find((d) => String(d.dept_id) === String(draft.dept_id));
  if (!department) {
    return {
      intent: 'dept_assign',
      reply: 'That department is not available on the selected branch. Select a department again.',
      ...(await afterBranch(orgId, { branch_id: draft.branch_id, name: draft.branch_name }, {})),
    };
  }

  const assetRes = await db.query(
    `
    SELECT a.asset_id, a.text AS asset_name, a.branch_id, a.org_id, a.current_status,
           at.assignment_type, at.text AS asset_type_name
      FROM "tblAssets" a
      LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
     WHERE a.asset_id = $1
       AND a.org_id = $2
    `,
    [assetId, orgId],
  );
  const asset = assetRes.rows[0];
  if (!asset) {
    const retry = await afterDepartment(orgId, draft, department);
    return { ...retry, reply: `Asset **${assetId}** was not found.\n\n${retry.reply}` };
  }
  if (String(asset.branch_id) !== String(draft.branch_id)) {
    const retry = await afterDepartment(orgId, draft, department);
    return {
      ...retry,
      reply: `**${asset.asset_id}** is not on **${draft.branch_name}**.\n\n${retry.reply}`,
    };
  }
  if (String(asset.current_status || '') !== 'Active') {
    const retry = await afterDepartment(orgId, draft, department);
    return {
      ...retry,
      reply: `**${asset.asset_id}** is not Active, so it cannot be assigned.\n\n${retry.reply}`,
    };
  }
  if (String(asset.assignment_type || '').toLowerCase() !== 'department') {
    const retry = await afterDepartment(orgId, draft, department);
    return {
      ...retry,
      reply: `**${asset.asset_id}** can only be assigned to a user, not a department.\n\n${retry.reply}`,
    };
  }

  const current = await db.query(
    `
    SELECT asset_assign_id
      FROM "tblAssetAssignments"
     WHERE asset_id = $1
       AND action = 'A'
       AND latest_assignment_flag = true
     LIMIT 1
    `,
    [asset.asset_id],
  );
  if (current.rows.length) {
    const retry = await afterDepartment(orgId, draft, department);
    return {
      ...retry,
      reply: `**${asset.asset_id}** is already assigned.\n\n${retry.reply}`,
    };
  }

  let assignId = `AA${Date.now()}`;
  const exists = await assetAssignmentModel.checkAssetAssignmentExists(assignId);
  if (exists.rows.length) assignId = `AA${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;

  await assetAssignmentModel.insertAssetAssignment({
    asset_assign_id: assignId,
    dept_id: department.dept_id,
    asset_id: asset.asset_id,
    org_id: orgId,
    employee_int_id: null,
    action: 'A',
    action_by: userId || null,
    latest_assignment_flag: true,
  });

  assignmentCache.invalidateOrgCaches(orgId).catch(() => {});

  const remaining = await afterDepartment(orgId, draft, department);
  return {
    ...remaining,
    reply:
      `Assigned **${asset.asset_id}** — ${asset.asset_name || asset.asset_id} to **${department.name}** (${draft.branch_name}).\n\n` +
      remaining.reply,
    facts: {
      ...(remaining.facts || {}),
      assigned: {
        asset_id: asset.asset_id,
        asset_name: asset.asset_name,
        dept_id: department.dept_id,
        dept_name: department.name,
        branch_id: draft.branch_id,
        branch_name: draft.branch_name,
        asset_assign_id: assignId,
      },
    },
    result: { success: true, asset_assign_id: assignId, asset_id: asset.asset_id },
  };
}

/**
 * Continue or start the department-assignment wizard.
 */
async function handleDeptAssignTurn(opts = {}) {
  const message = String(opts.message || '').trim();
  const action = opts.action || null;
  const draft = isDeptAssignDraft(opts.draft) ? opts.draft : null;
  const orgId = opts.orgId;
  const userCtx = {
    branchId: opts.userBranchId || null,
    hasSuperAccess: Boolean(opts.hasSuperAccess),
  };

  if (action === 'cancel_dept_assign' || (draft && isCancelMessage(message))) {
    return cancelReply(draft);
  }
  if (!draft && action === 'assign_dept_asset') {
    return {
      intent: 'dept_assign',
      reply: 'This department assignment has already ended.',
      draft: null,
      pending_intent: null,
      choices: [],
      facts: { ended: true },
      suggestions: ['Assign an asset to a department', 'List unassigned assets'],
    };
  }

  if (!orgId) {
    return {
      intent: 'dept_assign',
      reply: 'Organisation is missing, so department assignment cannot start.',
      choices: [],
    };
  }

  const branches = await listBranches(orgId, userCtx);

  const resolveBranch = async (branchId, text) => {
    if (branchId) {
      const hit = branches.find((b) => String(b.branch_id) === String(branchId));
      if (hit) return hit;
    }
    if (text) return bestMatch(text, branches, 'name', 'branch_id');
    return null;
  };

  if (action === 'select_branch' || (draft?.step === 'branch' && !action)) {
    const branch = await resolveBranch(opts.branchId, message);
    if (!branch) {
      const restart = await startWizard(orgId, userCtx);
      return {
        ...restart,
        reply: message
          ? `I could not match **${message}** to a branch. Select a branch.`
          : restart.reply,
      };
    }
    return afterBranch(orgId, branch, userCtx);
  }

  if (action === 'select_department' || (draft?.step === 'department' && !action)) {
    const branchId = opts.branchId || draft?.branch_id;
    const branch = branches.find((b) => String(b.branch_id) === String(branchId));
    if (!branch) return startWizard(orgId, userCtx);
    const departments = await listDepartments(orgId, branch.branch_id);
    let department = null;
    if (opts.deptId) {
      department = departments.find((d) => String(d.dept_id) === String(opts.deptId)) || null;
    }
    if (!department && message) {
      department = bestMatch(message, departments, 'name', 'dept_id');
    }
    if (!department) {
      const retry = await afterBranch(orgId, branch, userCtx);
      return {
        ...retry,
        reply: message
          ? `I could not match **${message}** to a department on **${branch.name}**. Select a department.`
          : retry.reply,
      };
    }
    return afterDepartment(
      orgId,
      {
        branch_id: branch.branch_id,
        branch_name: branch.name,
      },
      department,
    );
  }

  if (action === 'assign_dept_asset' || (draft?.step === 'asset' && !action)) {
    const workingDraft = {
      source: 'dept_assign',
      step: 'asset',
      branch_id: opts.branchId || draft?.branch_id,
      branch_name: draft?.branch_name,
      dept_id: opts.deptId || draft?.dept_id,
      dept_name: draft?.dept_name,
    };
    if (!workingDraft.branch_id || !workingDraft.dept_id) {
      return startWizard(orgId, userCtx);
    }
    if (!workingDraft.branch_name) {
      const branch = branches.find((b) => String(b.branch_id) === String(workingDraft.branch_id));
      workingDraft.branch_name = branch?.name || workingDraft.branch_id;
    }

    let assetId = opts.assetId || null;
    if (!assetId && message) {
      const assets = await listAssignableAssets(orgId, workingDraft.branch_id);
      const idHit = message.match(/\bASS\d+\b/i);
      if (idHit) assetId = idHit[0].toUpperCase();
      else {
        const matched = bestMatch(
          message.replace(/^assign\s+/i, ''),
          assets.map((a) => ({ ...a, name: `${a.asset_id} ${a.asset_name || ''}` })),
          'name',
          'asset_id',
        );
        assetId = matched?.asset_id || null;
      }
    }
    if (!assetId) {
      const departments = await listDepartments(orgId, workingDraft.branch_id);
      const department =
        departments.find((d) => String(d.dept_id) === String(workingDraft.dept_id)) || {
          dept_id: workingDraft.dept_id,
          name: workingDraft.dept_name || workingDraft.dept_id,
        };
      const retry = await afterDepartment(orgId, workingDraft, department);
      return {
        ...retry,
        reply: message
          ? `I could not match **${message}** to an assignable asset. Tap Assign, or type the asset id.`
          : retry.reply,
      };
    }
    return assignAsset({
      orgId,
      userId: opts.userId,
      draft: workingDraft,
      assetId,
    });
  }

  return startWizard(orgId, userCtx);
}

module.exports = {
  detectDeptAssignQuery,
  handleDeptAssignTurn,
  isDeptAssignDraft,
  cancelReply,
  listBranches,
  listDepartments,
  listAssignableAssets,
};
