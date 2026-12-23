/**
 * Employee assignment wizard for RIO AI chat.
 * Branch → department → employee → assigned list (Unassign) and free assets (Assign).
 * After an unassign, the same asset can be assigned to another employee.
 */
const { getDbFromContext } = require('../utils/dbContext');
const catalog = require('./rioModuleCatalog');
const rioAssetGlance = require('./rioAssetGlanceService');
const rioDeptAssign = require('./rioDeptAssignService');
const assignmentCache = require('../utils/assignmentCache');
const assetAssignmentModel = require('../models/assetAssignmentModel');

const CHOICE_LIMIT = 20;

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

function detectEmpAssignQuery(message) {
  const raw = String(message || '');
  const t = normalizeText(raw);
  if (!t) return null;
  if (rioAssetGlance.detectDecommissionedQuery(raw)) return null;

  if (
    /\b(open|go to|where is|take me|navigate|screen|page|menu)\b/.test(t) &&
    !/\b(want to assign|assign an|assign asset|assign the|unassign)\b/.test(t)
  ) {
    return null;
  }

  // Count / named-person retrieval stays on the existing employee assignment answer.
  if (rioAssetGlance.detectEmployeeAssignmentQuery(raw)) return null;
  if (
    /\b(how many|count|total|list|listing|which)\b/.test(t) &&
    /\b(assigned|unassigned)\b/.test(t) &&
    !/\b(assign|assignment|unassign)\b/.test(t)
  ) {
    return null;
  }

  const aboutEmployee = /\b(employee|employees|staff|member|members)\b/.test(t);
  const wantsWizard =
    /\b(assign|assignment|unassign)\b/.test(t) ||
    /\bun[- ]?assign\b/i.test(raw) ||
    /\bi (want|would like|need) to (assign|unassign)\b/.test(t);

  if (!aboutEmployee || !wantsWizard) return null;
  if (/\b(spare|spares|restock|production|maintenance|breakdown)\b/.test(t)) return null;

  return { intent: 'emp_assign', confidence: 0.94 };
}

function isEmpAssignDraft(draft) {
  return Boolean(draft && draft.source === 'emp_assign');
}

function isCancelMessage(message) {
  const t = normalizeText(message);
  return /^(cancel|stop|abort|never mind|nevermind)$/.test(t);
}

function scoreName(query, name, id) {
  const q = compact(query);
  const n = compact(name);
  const i = compact(id);
  if (!q) return 0;
  if (q === n || q === i) return 100;
  if (n.startsWith(q) || (n && q.startsWith(n))) return 80;
  if ((n && n.includes(q)) || (n && q.includes(n))) return 60;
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

function editDistance(a, b) {
  const s = String(a || '');
  const t = String(b || '');
  const prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= t.length; j += 1) {
      const nextDiag = prev[j];
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost);
      diag = nextDiag;
    }
  }
  return prev[t.length];
}

function employeeNameHint(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/\bun[- ]?assign(?:ed)?\b/g, ' ')
    .replace(
      /\b(i|we|would|like|want|need|to|the|and|then|assign|another|other|employee|employees|staff|member|please|from|for)\b/g,
      ' ',
    )
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fuzzyEmployee(hint, employees) {
  const q = compact(hint);
  if (!q || q.length < 3) return null;
  let best = null;
  let bestScore = 0;
  for (const emp of employees || []) {
    const full = compact(emp.name);
    const first = compact(String(emp.name || '').split(/\s+/)[0]);
    let score = scoreName(hint, emp.name, emp.employee_id);
    if (first && (first === q || editDistance(first, q) <= 1)) score = Math.max(score, 85);
    if (full && editDistance(full, q) <= 2) score = Math.max(score, 80);
    if (score > bestScore) {
      bestScore = score;
      best = emp;
    }
  }
  return bestScore >= 70 ? best : null;
}

async function findEmployeeByHint(hint, deptId) {
  if (!hint) return null;
  if (deptId) {
    const local = fuzzyEmployee(hint, await listEmployees(deptId));
    if (local) return { ...local, dept_id: deptId };
  }
  const db = getDb();
  const { rows } = await db.query(
    `
    SELECT emp_int_id, employee_id, dept_id,
           COALESCE(NULLIF(name, ''), NULLIF(full_name, ''), employee_id) AS name
      FROM "tblEmployees"
     WHERE COALESCE(int_status, 1) = 1
    `,
  );
  const hit = fuzzyEmployee(hint, rows);
  return hit || null;
}

async function departmentPlacement(deptId) {
  const db = getDb();
  const { rows } = await db.query(
    `
    SELECT d.dept_id,
           d.text AS dept_name,
           COALESCE(bd.branch_id, d.branch_id) AS branch_id,
           b.text AS branch_name
      FROM "tblDepartments" d
      LEFT JOIN "tblBR_DEPT" bd ON bd.dept_id = d.dept_id AND COALESCE(bd.int_status, 1) = 1
      LEFT JOIN "tblBranches" b ON b.branch_id = COALESCE(bd.branch_id, d.branch_id)
     WHERE d.dept_id = $1
     LIMIT 1
    `,
    [deptId],
  );
  return rows[0] || null;
}

function assetLabel(row) {
  const desc = String(row.description || '').trim();
  if (desc && desc.toUpperCase() !== 'NULL') return desc;
  return row.asset_name || row.text || row.asset_id;
}

async function listEmployees(deptId) {
  const db = getDb();
  const { rows } = await db.query(
    `
    SELECT emp_int_id, employee_id, COALESCE(NULLIF(name, ''), NULLIF(full_name, ''), employee_id) AS name
      FROM "tblEmployees"
     WHERE dept_id = $1
       AND COALESCE(int_status, 1) = 1
     ORDER BY name
    `,
    [deptId],
  );
  return rows.map((r) => ({
    emp_int_id: r.emp_int_id,
    employee_id: r.employee_id,
    name: r.name,
  }));
}

async function listAssignedAssets(empIntId) {
  const db = getDb();
  const { rows } = await db.query(
    `
    SELECT aa.asset_assign_id,
           aa.asset_id,
           aa.dept_id,
           aa.employee_int_id,
           aa.org_id,
           a.text AS asset_name,
           a.description,
           a.branch_id,
           at.text AS asset_type_name
      FROM "tblAssetAssignments" aa
      LEFT JOIN "tblAssets" a ON a.asset_id = aa.asset_id
      LEFT JOIN "tblAssetTypes" at ON at.asset_type_id = a.asset_type_id
     WHERE aa.employee_int_id = $1
       AND aa.action = 'A'
       AND aa.latest_assignment_flag = true
     ORDER BY aa.action_on DESC
    `,
    [empIntId],
  );
  return rows;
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
       AND LOWER(COALESCE(at.assignment_type, '')) = 'user'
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

function employeeChoices(employees) {
  return employees.map((e) => ({
    kind: 'employee',
    id: e.employee_id,
    emp_int_id: e.emp_int_id,
    label: e.name,
    action: 'select_employee',
  }));
}

function assignedChoices(rows) {
  return rows.slice(0, CHOICE_LIMIT).map((a) => ({
    kind: 'assigned',
    id: a.asset_assign_id,
    asset_id: a.asset_id,
    label: `${a.asset_id} — ${assetLabel(a)}`,
    action: 'unassign_emp_asset',
    button: 'Unassign',
    asset_name: assetLabel(a),
    asset_type_name: a.asset_type_name || null,
  }));
}

function assetChoices(assets) {
  return assets.slice(0, CHOICE_LIMIT).map((a) => ({
    kind: 'asset',
    id: a.asset_id,
    asset_id: a.asset_id,
    label: `${a.asset_id} — ${assetLabel(a)}`,
    action: 'assign_emp_asset',
    button: 'Assign',
    asset_name: assetLabel(a),
    asset_type_name: a.asset_type_name || null,
  }));
}

function cancelReply(draft) {
  const dept = String(draft?.dept_name || '').trim();
  const reply = dept
    ? `Thanks for the ${dept} employee assignment.`
    : 'Thanks for the employee assignment.';
  return {
    intent: 'emp_assign',
    reply,
    draft: null,
    pending_intent: null,
    choices: [],
    facts: { cancelled: true, dept_name: dept || null, assignment: 'employee' },
    suggestions: ['Assign an asset to an employee', 'Assign an asset to a department'],
  };
}

function baseDraft(extra) {
  return { source: 'emp_assign', ...extra };
}

async function startWizard(orgId, userCtx) {
  const branches = await rioDeptAssign.listBranches(orgId, userCtx);
  if (!branches.length) {
    return {
      intent: 'emp_assign',
      reply: 'No branches are available for employee assignment.',
      choices: [],
    };
  }
  return {
    intent: 'emp_assign',
    reply:
      '**Employee assignment**\nSelect a **branch**. Then choose the department and the employee. I will list assets already assigned so you can unassign one, and show Assign buttons for free assets.',
    choices: branchChoices(branches),
    choice_prompt: 'Select branch',
    draft: baseDraft({ step: 'branch' }),
    pending_intent: 'emp_assign',
    facts: { step: 'branch', branches },
    suggestions: ['Cancel'],
  };
}

async function afterBranch(orgId, branch) {
  const departments = await rioDeptAssign.listDepartments(orgId, branch.branch_id);
  if (!departments.length) {
    return {
      intent: 'emp_assign',
      reply: `**${branch.name}** has no departments mapped. Select another branch.`,
      choices: branchChoices(await rioDeptAssign.listBranches(orgId, {})),
      choice_prompt: 'Select branch',
      draft: baseDraft({ step: 'branch' }),
      pending_intent: 'emp_assign',
      facts: { step: 'branch' },
      suggestions: ['Cancel'],
    };
  }
  return {
    intent: 'emp_assign',
    reply: `Branch: **${branch.name}**\nSelect a **department**.`,
    choices: departmentChoices(departments),
    choice_prompt: 'Select department',
    draft: baseDraft({
      step: 'department',
      branch_id: branch.branch_id,
      branch_name: branch.name,
    }),
    pending_intent: 'emp_assign',
    facts: { step: 'department', branch, departments },
    suggestions: ['Cancel'],
  };
}

async function afterDepartment(orgId, draft, department) {
  const employees = await listEmployees(department.dept_id);
  const nextDraft = baseDraft({
    step: 'employee',
    branch_id: draft.branch_id,
    branch_name: draft.branch_name,
    dept_id: department.dept_id,
    dept_name: department.name,
  });
  if (!employees.length) {
    return {
      intent: 'emp_assign',
      reply: `Department: **${department.name}**\nNo employees are listed in this department.`,
      choices: [],
      draft: nextDraft,
      pending_intent: 'emp_assign',
      facts: { step: 'employee', department, employees: [] },
      suggestions: ['Cancel'],
    };
  }
  return {
    intent: 'emp_assign',
    reply: `Department: **${department.name}** · Branch: **${draft.branch_name}**\nSelect an **employee**.`,
    choices: employeeChoices(employees),
    choice_prompt: 'Select employee',
    draft: nextDraft,
    pending_intent: 'emp_assign',
    facts: { step: 'employee', department, branch_name: draft.branch_name, employees },
    suggestions: ['Cancel'],
  };
}

async function employeeBoard(orgId, draft, employee, note) {
  const assigned = await listAssignedAssets(employee.emp_int_id);
  const free = await listAssignableAssets(orgId, draft.branch_id);
  const nextDraft = baseDraft({
    step: 'manage',
    branch_id: draft.branch_id,
    branch_name: draft.branch_name,
    dept_id: draft.dept_id,
    dept_name: draft.dept_name,
    employee_id: employee.employee_id,
    emp_int_id: employee.emp_int_id,
    employee_name: employee.name,
  });

  const lines = [];
  if (note) lines.push(note, '');
  lines.push(
    `**${employee.name}** · ${draft.dept_name} · ${draft.branch_name}`,
    '',
    `**Assigned assets:** **${assigned.length}**`,
  );
  if (!assigned.length) lines.push('No assets are assigned to this employee.');
  else {
    assigned.slice(0, CHOICE_LIMIT).forEach((a, i) => {
      lines.push(`${i + 1}. **${a.asset_id}** — ${assetLabel(a)}`);
    });
  }
  lines.push('', `**Available to assign:** **${free.length}**`);
  if (!free.length) lines.push('No free employee-assignable assets on this branch.');
  else lines.push('Tap **Assign** to give a free asset to this employee.');
  if (assigned.length) lines.push('Tap **Unassign** to release an assigned asset, then assign it to another employee.');

  const choices = [
    ...assignedChoices(assigned),
    ...assetChoices(free),
    {
      kind: 'switch',
      id: 'switch_employee',
      label: 'Choose another employee',
      action: 'switch_employee',
    },
  ];

  return {
    intent: 'emp_assign',
    reply: lines.join('\n'),
    choices,
    choice_prompt: 'Assigned and available assets',
    draft: nextDraft,
    pending_intent: 'emp_assign',
    facts: {
      step: 'manage',
      branch_name: draft.branch_name,
      dept_name: draft.dept_name,
      employee,
      assigned,
      free,
      assigned_count: assigned.length,
      free_count: free.length,
      note: note || null,
    },
    suggestions: ['Cancel'],
  };
}

async function resolveEmployee(deptId, employeeId, empIntId, text) {
  const employees = await listEmployees(deptId);
  if (empIntId) {
    const hit = employees.find((e) => String(e.emp_int_id) === String(empIntId));
    if (hit) return hit;
  }
  if (employeeId) {
    const hit = employees.find(
      (e) => String(e.employee_id) === String(employeeId) || String(e.emp_int_id) === String(employeeId),
    );
    if (hit) return hit;
  }
  if (text) {
    return (
      bestMatch(text, employees, 'name', 'employee_id') ||
      bestMatch(text, employees, 'name', 'emp_int_id')
    );
  }
  return null;
}

async function assignAsset({ orgId, userId, draft, assetId }) {
  const employee = await resolveEmployee(draft.dept_id, draft.employee_id, draft.emp_int_id, null);
  if (!employee) return startWizard(orgId, {});

  const db = getDb();
  const assetRes = await db.query(
    `
    SELECT a.asset_id, a.text AS asset_name, a.description, a.branch_id, a.current_status,
           at.assignment_type
      FROM "tblAssets" a
      LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
     WHERE a.asset_id = $1 AND a.org_id = $2
    `,
    [assetId, orgId],
  );
  const asset = assetRes.rows[0];
  const board = () => employeeBoard(orgId, draft, employee);

  if (!asset) {
    const retry = await board();
    return { ...retry, reply: `Asset **${assetId}** was not found.\n\n${retry.reply}` };
  }
  if (String(asset.branch_id) !== String(draft.branch_id)) {
    const retry = await board();
    return { ...retry, reply: `**${asset.asset_id}** is not on **${draft.branch_name}**.\n\n${retry.reply}` };
  }
  if (String(asset.current_status || '') !== 'Active') {
    const retry = await board();
    return { ...retry, reply: `**${asset.asset_id}** is not Active.\n\n${retry.reply}` };
  }
  if (String(asset.assignment_type || '').toLowerCase() !== 'user') {
    const retry = await board();
    return {
      ...retry,
      reply: `**${asset.asset_id}** is assigned to a department, not an employee.\n\n${retry.reply}`,
    };
  }

  const current = await db.query(
    `
    SELECT asset_assign_id
      FROM "tblAssetAssignments"
     WHERE asset_id = $1 AND action = 'A' AND latest_assignment_flag = true
     LIMIT 1
    `,
    [asset.asset_id],
  );
  if (current.rows.length) {
    const retry = await board();
    return { ...retry, reply: `**${asset.asset_id}** is already assigned. Unassign it first.\n\n${retry.reply}` };
  }

  let assignId = `AA${Date.now()}`;
  const exists = await assetAssignmentModel.checkAssetAssignmentExists(assignId);
  if (exists.rows.length) assignId = `AA${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;

  await assetAssignmentModel.insertAssetAssignment({
    asset_assign_id: assignId,
    dept_id: draft.dept_id,
    asset_id: asset.asset_id,
    org_id: orgId,
    employee_int_id: employee.emp_int_id,
    action: 'A',
    action_by: userId || null,
    latest_assignment_flag: true,
  });
  assignmentCache.invalidateOrgCaches(orgId).catch(() => {});

  const note = `Assigned **${asset.asset_id}** — ${assetLabel(asset)} to **${employee.name}**.`;
  const next = await employeeBoard(orgId, draft, employee, note);
  return {
    ...next,
    result: { success: true, asset_assign_id: assignId, asset_id: asset.asset_id },
    facts: { ...next.facts, assigned_now: { asset_id: asset.asset_id, asset_name: assetLabel(asset) } },
  };
}

async function unassignAsset({ orgId, userId, draft, assignId, assetId }) {
  const employee = await resolveEmployee(draft.dept_id, draft.employee_id, draft.emp_int_id, null);
  if (!employee) return startWizard(orgId, {});

  const assigned = await listAssignedAssets(employee.emp_int_id);
  const row =
    assigned.find((a) => String(a.asset_assign_id) === String(assignId)) ||
    assigned.find((a) => String(a.asset_id) === String(assetId)) ||
    null;

  if (!row) {
    const retry = await employeeBoard(orgId, draft, employee);
    return {
      ...retry,
      reply: `That asset is not currently assigned to **${employee.name}**.\n\n${retry.reply}`,
    };
  }

  await assetAssignmentModel.updateAssetAssignment(row.asset_assign_id, {
    dept_id: row.dept_id,
    asset_id: row.asset_id,
    org_id: row.org_id || orgId,
    employee_int_id: row.employee_int_id,
    action: 'C',
    action_by: userId || null,
    latest_assignment_flag: false,
  });
  assignmentCache.invalidateOrgCaches(orgId).catch(() => {});

  const note =
    `Unassigned **${row.asset_id}** — ${assetLabel(row)} from **${employee.name}**.\n` +
    'Assign it to this employee again, or tap **Choose another employee** and then Assign.';
  const next = await employeeBoard(orgId, draft, employee, note);
  return {
    ...next,
    result: { success: true, unassigned: true, asset_id: row.asset_id, asset_assign_id: row.asset_assign_id },
    facts: {
      ...next.facts,
      unassigned_now: { asset_id: row.asset_id, asset_name: assetLabel(row), employee_name: employee.name },
    },
  };
}

async function handleEmpAssignTurn(opts = {}) {
  const message = String(opts.message || '').trim();
  const rawMessage = String(opts.rawMessage || message).trim();
  const action = opts.action || null;
  const draft = isEmpAssignDraft(opts.draft) ? opts.draft : null;
  const orgId = opts.orgId;
  const userCtx = {
    branchId: opts.userBranchId || null,
    hasSuperAccess: Boolean(opts.hasSuperAccess),
  };

  if (action === 'cancel_emp_assign' || (draft && isCancelMessage(message))) {
    return cancelReply(draft);
  }
  const continuation = new Set([
    'select_employee',
    'assign_emp_asset',
    'unassign_emp_asset',
    'switch_employee',
  ]);
  if (!draft && continuation.has(action)) {
    return {
      intent: 'emp_assign',
      reply: 'This employee assignment has already ended.',
      draft: null,
      pending_intent: null,
      choices: [],
      facts: { ended: true },
      suggestions: ['Assign an asset to an employee', 'Assign an asset to a department'],
    };
  }
  if (!orgId) {
    return { intent: 'emp_assign', reply: 'Organisation is missing, so employee assignment cannot start.', choices: [] };
  }

  const branches = await rioDeptAssign.listBranches(orgId, userCtx);
  const resolveBranch = (branchId, text) => {
    if (branchId) {
      const hit = branches.find((b) => String(b.branch_id) === String(branchId));
      if (hit) return hit;
    }
    if (text) return bestMatch(text, branches, 'name', 'branch_id');
    return null;
  };

  if (action === 'select_branch' || (draft?.step === 'branch' && !action)) {
    const branch = resolveBranch(opts.branchId, message);
    if (!branch) {
      const restart = await startWizard(orgId, userCtx);
      return {
        ...restart,
        reply: message ? `I could not match **${message}** to a branch. Select a branch.` : restart.reply,
      };
    }
    return afterBranch(orgId, branch);
  }

  if (action === 'select_department' || (draft?.step === 'department' && !action)) {
    const branchId = opts.branchId || draft?.branch_id;
    const branch = branches.find((b) => String(b.branch_id) === String(branchId));
    if (!branch) return startWizard(orgId, userCtx);
    const departments = await rioDeptAssign.listDepartments(orgId, branch.branch_id);
    let department = opts.deptId
      ? departments.find((d) => String(d.dept_id) === String(opts.deptId))
      : null;
    if (!department && message) department = bestMatch(message, departments, 'name', 'dept_id');
    if (!department) {
      const retry = await afterBranch(orgId, branch);
      return {
        ...retry,
        reply: message
          ? `I could not match **${message}** to a department on **${branch.name}**. Select a department.`
          : retry.reply,
      };
    }
    return afterDepartment(
      orgId,
      { branch_id: branch.branch_id, branch_name: branch.name },
      department,
    );
  }

  if (action === 'switch_employee') {
    if (!draft?.dept_id) return startWizard(orgId, userCtx);
    return afterDepartment(orgId, draft, { dept_id: draft.dept_id, name: draft.dept_name });
  }

  if (action === 'select_employee' || (draft?.step === 'employee' && !action)) {
    const deptId = opts.deptId || draft?.dept_id;
    if (!deptId) return startWizard(orgId, userCtx);
    const employee = await resolveEmployee(deptId, opts.employeeId, opts.empIntId, message);
    if (!employee) {
      const retry = await afterDepartment(orgId, draft || {}, {
        dept_id: deptId,
        name: draft?.dept_name || deptId,
      });
      return {
        ...retry,
        reply: message ? `I could not match **${message}** to an employee. Select an employee.` : retry.reply,
      };
    }
    return employeeBoard(orgId, draft || {}, employee);
  }

  const manageDraft = draft?.step === 'manage' ? draft : null;
  const wantsUnassign = /\bun[- ]?assign/i.test(rawMessage);
  const wantsAnotherEmployee = /\b(another employee|other employee|assign another)\b/i.test(rawMessage);

  // "unassign Vignesh and assign another employee" keeps the department and shows employees again.
  if (!action && wantsUnassign && (manageDraft || draft?.dept_id || draft?.step === 'employee')) {
    const working = manageDraft || draft;
    const hint = employeeNameHint(rawMessage);
    let employee = hint ? await findEmployeeByHint(hint, working?.dept_id) : null;
    if (!employee && working?.emp_int_id) {
      employee = await resolveEmployee(working.dept_id, working.employee_id, working.emp_int_id, null);
    }
    if (!employee) {
      if (working?.dept_id) {
        const picker = await afterDepartment(orgId, working, {
          dept_id: working.dept_id,
          name: working.dept_name,
        });
        return {
          ...picker,
          reply: `I could not match that employee. Select the employee to unassign.\n\n${picker.reply}`,
        };
      }
      return startWizard(orgId, userCtx);
    }

    const place = await departmentPlacement(employee.dept_id || working?.dept_id);
    const deptDraft = {
      source: 'emp_assign',
      branch_id: place?.branch_id || working?.branch_id,
      branch_name: place?.branch_name || working?.branch_name,
      dept_id: employee.dept_id || working?.dept_id,
      dept_name: place?.dept_name || working?.dept_name,
    };

    const assigned = await listAssignedAssets(employee.emp_int_id);
    const released = [];
    for (const row of assigned) {
      await assetAssignmentModel.updateAssetAssignment(row.asset_assign_id, {
        dept_id: row.dept_id,
        asset_id: row.asset_id,
        org_id: row.org_id || orgId,
        employee_int_id: row.employee_int_id,
        action: 'C',
        action_by: opts.userId || null,
        latest_assignment_flag: false,
      });
      released.push(row);
    }
    if (released.length) assignmentCache.invalidateOrgCaches(orgId).catch(() => {});

    const picker = await afterDepartment(orgId, deptDraft, {
      dept_id: deptDraft.dept_id,
      name: deptDraft.dept_name,
    });
    const releasedText = released.length
      ? released.map((row) => `**${row.asset_id}** — ${assetLabel(row)}`).join(', ')
      : 'no assigned assets';
    return {
      ...picker,
      reply:
        `Unassigned ${releasedText} from **${employee.name}**.\n` +
        'Select an employee to assign again.\n\n' +
        picker.reply,
      facts: {
        ...(picker.facts || {}),
        unassigned_now: {
          employee_name: employee.name,
          assets: released.map((row) => ({ asset_id: row.asset_id, asset_name: assetLabel(row) })),
        },
      },
      result: {
        success: true,
        unassigned: true,
        employee_int_id: employee.emp_int_id,
        asset_ids: released.map((row) => row.asset_id),
        assign_ids: released.map((row) => row.asset_assign_id),
      },
    };
  }

  if (action === 'unassign_emp_asset' || (manageDraft && !action && wantsUnassign)) {
    if (!manageDraft && !draft?.emp_int_id) return startWizard(orgId, userCtx);
    const working = manageDraft || draft;
    let assignId = opts.assetAssignId || null;
    let assetId = opts.assetId || null;
    if (!assignId && !assetId) {
      const idHit = rawMessage.match(/\bASS\d+\b/i);
      if (idHit) assetId = idHit[0].toUpperCase();
      else {
        const assigned = await listAssignedAssets(working.emp_int_id);
        const matched = bestMatch(
          rawMessage.replace(/un[- ]?assign(ed)?/i, ''),
          assigned.map((a) => ({ ...a, name: `${a.asset_id} ${assetLabel(a)}` })),
          'name',
          'asset_id',
        );
        assetId = matched?.asset_id || null;
        assignId = matched?.asset_assign_id || null;
      }
    }
    return unassignAsset({
      orgId,
      userId: opts.userId,
      draft: working,
      assignId,
      assetId,
    });
  }

  if (manageDraft && !action && /\b(another employee|other employee|change employee|choose another)\b/.test(normalizeText(message))) {
    return afterDepartment(orgId, manageDraft, { dept_id: manageDraft.dept_id, name: manageDraft.dept_name });
  }

  if (action === 'assign_emp_asset' || (manageDraft && !action)) {
    const working = manageDraft || draft;
    if (!working?.emp_int_id) return startWizard(orgId, userCtx);
    let assetId = opts.assetId || null;
    if (!assetId && message) {
      const idHit = rawMessage.match(/\bASS\d+\b/i);
      if (idHit) assetId = idHit[0].toUpperCase();
      else {
        const free = await listAssignableAssets(orgId, working.branch_id);
        const matched = bestMatch(
          message.replace(/^assign\s+/i, ''),
          free.map((a) => ({ ...a, name: `${a.asset_id} ${assetLabel(a)}` })),
          'name',
          'asset_id',
        );
        assetId = matched?.asset_id || null;
      }
    }
    if (!assetId) {
      const employee = await resolveEmployee(working.dept_id, working.employee_id, working.emp_int_id, null);
      const retry = await employeeBoard(orgId, working, employee);
      return {
        ...retry,
        reply: message
          ? `I could not match **${message}** to an assigned or free asset. Tap Unassign or Assign.`
          : retry.reply,
      };
    }
    return assignAsset({ orgId, userId: opts.userId, draft: working, assetId });
  }

  if (manageDraft && !action) {
    const employee = await resolveEmployee(manageDraft.dept_id, manageDraft.employee_id, manageDraft.emp_int_id, null);
    return employeeBoard(orgId, manageDraft, employee);
  }

  return startWizard(orgId, userCtx);
}

module.exports = {
  detectEmpAssignQuery,
  handleEmpAssignTurn,
  isEmpAssignDraft,
  cancelReply,
  listEmployees,
  listAssignedAssets,
  listAssignableAssets,
};
