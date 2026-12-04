const { getDb } = require("../utils/dbContext");
const { readInvoiceContent } = require("../utils/taxInvoiceContent");

const OPEN_STATUSES = ["NEW", "OPEN", "SNOOZED", "UNREAD"];
const TITLE_SCHEDULED = "Tax Due Scheduled";
const TITLE_MISSED = "Tax Due Missed";
const TITLE_LAND_TAX = "Land Tax";
const LEAD_DAYS = 10;

const makeNotifyId = () => {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `TAX${ts}${rnd}`;
};

const toLocalDay = (value) => {
  if (!value) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const [year, month, day] = value.slice(0, 10).split("-").map(Number);
    return new Date(year, month - 1, day);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0) {
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
};

const formatTaxDate = (date) =>
  date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

const getTaxPhase = (taxDueDate) => {
  const due = toLocalDay(taxDueDate);
  if (!due) return null;
  const today = toLocalDay(new Date());
  const daysUntilDue = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (daysUntilDue > LEAD_DAYS) return null;

  const dueLabel = formatTaxDate(due);
  if (daysUntilDue < 0) {
    return {
      isMissed: true,
      title: TITLE_MISSED,
      body: `Tax due on ${dueLabel} has been missed.`,
      daysUntilDue,
    };
  }

  return {
    isMissed: false,
    title: TITLE_SCHEDULED,
    body: `Tax due has been scheduled on ${dueLabel}.`,
    daysUntilDue,
  };
};

const listTaxDueLands = async (orgId) => {
  const res = await getDb().query(
    `
      SELECT
        a.asset_id,
        COALESCE(NULLIF(BTRIM(a.description), ''), NULLIF(BTRIM(a.text), ''), a.asset_id) AS name,
        a.tax_due_date
      FROM "tblAssets" a
      WHERE a.org_id = $1
      ORDER BY name ASC
    `,
    [orgId]
  );
  return res.rows;
};

const getTaxNotificationsByUser = async ({
  empIntId,
  orgId,
  branchId,
  hasSuperAccess = false,
}) => {
  const params = [empIntId, orgId];
  let branchFilter = "";
  if (!hasSuperAccess && branchId) {
    params.push(branchId);
    branchFilter = ` AND (a.branch_id = $${params.length} OR a.branch_id IS NULL)`;
  }

  const res = await getDb().query(
    `
      SELECT
        n.notify_id,
        n.asset_id,
        n.status,
        n.title,
        n.body,
        n.created_on,
        n.last_seen_on,
        n.snooze_days,
        a.tax_due_date,
        COALESCE(NULLIF(BTRIM(a.description), ''), NULLIF(BTRIM(a.text), ''), a.asset_id) AS asset_name
      FROM "tblAssetWarrantyNotify" n
      INNER JOIN "tblAssets" a ON a.asset_id = n.asset_id AND a.org_id = n.org_id
      WHERE n.emp_int_id = $1
        AND n.org_id = $2
        AND n.notify_type = 'TAX'
        AND UPPER(n.status) <> 'RESOLVED'
        AND UPPER(n.status) <> 'CLOSED'
        ${branchFilter}
      ORDER BY a.tax_due_date ASC, n.created_on DESC
      LIMIT 200
    `,
    params
  );

  return res.rows.filter((row) => {
    if ((row.snooze_days || 0) <= 0 || !row.last_seen_on) return true;
    const availableOn = new Date(row.last_seen_on);
    availableOn.setDate(availableOn.getDate() + Number(row.snooze_days));
    return availableOn <= new Date();
  });
};

const invoiceGroupId = (docId) => `TAXINV_${docId}`.slice(0, 50);

const listLatestTaxInvoices = async (orgId) => {
  const res = await getDb().query(
    `
      SELECT DISTINCT ON (ad.asset_id)
        ad.a_d_id,
        ad.asset_id,
        ad.doc_path,
        COALESCE(NULLIF(BTRIM(dto.doc_type_text), ''), NULLIF(BTRIM(ad.doc_type_name), ''), 'Tax Invoice') AS doc_label,
        COALESCE(NULLIF(BTRIM(a.description), ''), NULLIF(BTRIM(a.text), ''), a.asset_id) AS asset_name,
        CASE
          WHEN ad.doc_path IS NOT NULL THEN
            SPLIT_PART(ad.doc_path, '/', ARRAY_LENGTH(STRING_TO_ARRAY(ad.doc_path, '/'), 1))
          ELSE NULL
        END AS file_name
      FROM "tblAssetDocs" ad
      INNER JOIN "tblAssets" a ON a.asset_id = ad.asset_id AND a.org_id = $1
      LEFT JOIN "tblDocTypeObjects" dto ON dto.dto_id = ad.dto_id
      WHERE COALESCE(ad.is_archived, false) = false
        AND (
          LOWER(COALESCE(dto.doc_type_text, '') || ' ' || COALESCE(ad.doc_type_name, '')) LIKE '%tax invoice%'
          OR LOWER(COALESCE(dto.doc_type_text, '') || ' ' || COALESCE(ad.doc_type_name, '')) LIKE '%tax receipt%'
        )
      ORDER BY ad.asset_id, ad.a_d_id DESC
    `,
    [orgId]
  );
  return res.rows;
};

const buildInvoiceBody = async (invoice) => {
  const label = invoice.asset_name || invoice.asset_id;
  const fileName = invoice.file_name || invoice.doc_label || "Tax invoice";
  let extracted = "";
  try {
    extracted = await readInvoiceContent(invoice.doc_path, fileName);
  } catch (error) {
    extracted = "";
  }
  if (extracted) {
    return `${label}\n${extracted}`.slice(0, 1000);
  }
  return `${label}: Tax invoice "${fileName}" was uploaded.`;
};

const ensureTaxNotificationsForOrg = async ({ orgId, empIntId = null }) => {
  const db = getDb();
  const invoices = await listLatestTaxInvoices(orgId);
  const activeGroups = invoices.map((invoice) => invoiceGroupId(invoice.a_d_id));

  await db.query(
    `
      UPDATE "tblAssetWarrantyNotify" n
      SET status = 'RESOLVED', last_seen_on = CURRENT_TIMESTAMP
      WHERE n.org_id = $1
        AND n.notify_type = 'TAX'
        AND UPPER(n.status) = ANY($2::text[])
        AND NOT (COALESCE(n.notif_group_id, '') = ANY($3::text[]))
    `,
    [orgId, OPEN_STATUSES, activeGroups]
  );

  const recipientsRes = await db.query(
    `
      SELECT DISTINCT u.emp_int_id
      FROM "tblUsers" u
      WHERE u.org_id = $1
        AND u.int_status = 1
        AND u.emp_int_id IS NOT NULL
    `,
    [orgId]
  );
  if (!recipientsRes.rows.length && empIntId) {
    recipientsRes.rows.push({ emp_int_id: empIntId });
  }

  let created = 0;
  for (const invoice of invoices) {
    const groupId = invoiceGroupId(invoice.a_d_id);
    const existing = await db.query(
      `
        SELECT emp_int_id
        FROM "tblAssetWarrantyNotify"
        WHERE org_id = $1
          AND notif_group_id = $2
          AND notify_type = 'TAX'
          AND UPPER(status) = ANY($3::text[])
      `,
      [orgId, groupId, OPEN_STATUSES]
    );
    const have = new Set(existing.rows.map((row) => row.emp_int_id));
    const missing = recipientsRes.rows.filter((row) => !have.has(row.emp_int_id));
    if (!missing.length) continue;

    const body = await buildInvoiceBody(invoice);
    for (const recipient of missing) {
      await db.query(
        `
          INSERT INTO "tblAssetWarrantyNotify"
            (notify_id, notif_group_id, asset_id, org_id, status, title, body, snooze_days, emp_int_id, created_on, notify_type)
          VALUES
            ($1, $2, $3, $4, 'NEW', $5, $6, 0, $7, CURRENT_TIMESTAMP, 'TAX')
        `,
        [makeNotifyId(), groupId, invoice.asset_id, orgId, TITLE_LAND_TAX, body, recipient.emp_int_id]
      );
      created += 1;
    }
  }

  return { scanned: invoices.length, created };
};

module.exports = {
  TITLE_SCHEDULED,
  TITLE_MISSED,
  getTaxPhase,
  listTaxDueLands,
  getTaxNotificationsByUser,
  ensureTaxNotificationsForOrg,
};
