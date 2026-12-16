const db = require('../config/db');
const { getDbFromContext } = require('../utils/dbContext');
const {
    applyFullAccessToNavigationTree,
    SYSTEM_ADMIN_JOB_ROLE_ID,
} = require('../utils/systemAdmin');
const { ensureMissingReportNav } = require('../utils/ensureMissingReportNav');
const { ensureUtilityNav } = require('../utils/ensureUtilityNav');
const { ensureConsumablesNav } = require('../utils/ensureConsumablesNav');
const { ensureInventoryNav } = require('../utils/ensureInventoryNav');

// Helper function to get database connection (tenant pool or default)
const getDb = () => getDbFromContext();


/**
 * Get navigation items for a specific job role filtered by platform
 * @param {string} job_role_id - The job role ID
 * @param {string} platform - Platform filter ('D' for Desktop, 'M' for Mobile)
 * @returns {Promise<Array>} Array of navigation items
 */
// Get navigation items for a specific job role
const getNavigationByJobRole = async (job_role_id, platform = 'D') => {
    const dbPool = getDb();

    const result = await dbPool.query(
        `SELECT 
            job_role_nav_id as id,
            int_status,
            job_role_id,
            parent_id,
            app_id,
            label,
            is_group,
            access_level,
            mob_desk as mobile_desktop,
            sequence
         FROM "tblJobRoleNav" 
         WHERE job_role_id = $1 AND int_status = 1 AND mob_desk = $2
         ORDER BY sequence, job_role_nav_id`,
        [job_role_id, platform]
    );
    return result.rows;
};

// Get all navigation items for all job roles
const getAllNavigationItems = async () => {
    const dbPool = getDb();

    const result = await dbPool.query(
        `SELECT 
            job_role_nav_id as id,
            int_status,
            job_role_id,
            parent_id,
            app_id,
            label,
            is_group,
            access_level,
            mob_desk as mobile_desktop,
            sequence
         FROM "tblJobRoleNav" 
         WHERE int_status = 1
         ORDER BY job_role_id, sequence, job_role_nav_id`
    );
    return result.rows;
};

// Create navigation item for a job role
const createNavigationItem = async (data) => {
    const {
        job_role_id,
        parent_id,
        app_id,
        label,
        is_group,
        seq,
        access_level,
        mobile_desktop = 'D'
    } = data;

    const dbPool = getDb();


    const result = await dbPool.query(
        `INSERT INTO "tblJobRoleNav" 
         (job_role_id, parent_id, app_id, label, is_group, seq, access_level, mobile_desktop, int_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1)
         RETURNING *`,
        [job_role_id, parent_id, app_id, label, is_group, seq, access_level, mobile_desktop]
    );
    return result.rows[0];
};

// Update navigation item
const updateNavigationItem = async (id, data) => {
    const {
        parent_id,
        app_id,
        label,
        is_group,
        seq,
        access_level,
        mobile_desktop
    } = data;

    const dbPool = getDb();


    const result = await dbPool.query(
        `UPDATE "tblJobRoleNav" 
         SET parent_id = $2, 
             app_id = $3, 
             label = $4, 
             is_group = $5, 
             seq = $6, 
             access_level = $7, 
             mobile_desktop = $8
         WHERE id = $1
         RETURNING *`,
        [id, parent_id, app_id, label, is_group, seq, access_level, mobile_desktop]
    );
    return result.rows[0];
};

// Delete navigation item
const deleteNavigationItem = async (id) => {
    const dbPool = getDb();

    const result = await dbPool.query(
        `UPDATE "tblJobRoleNav" 
         SET int_status = 0
         WHERE id = $1
         RETURNING *`,
        [id]
    );
    return result.rows[0];
};

/**
 * Get navigation structure for a job role organized by groups and filtered by platform
 * @param {string} job_role_id - The job role ID
 * @param {string} platform - Platform filter ('D' for Desktop, 'M' for Mobile)
 * @returns {Promise<Array>} Array of organized navigation items
 */
// Get navigation structure for a job role (organized by groups)
const getNavigationStructure = async (job_role_id, platform = 'D') => {
    const items = await getNavigationByJobRole(job_role_id, platform);
    
    // Create a map of all items
    const itemMap = new Map();
    const topLevelItems = [];
    
    // First pass: create item map and identify top-level items
    items.forEach(item => {
        itemMap.set(item.id, {
            ...item,
            children: []
        });
        
        // Top-level items are those without parents only (groups can be nested)
        if (!item.parent_id) {
            topLevelItems.push(itemMap.get(item.id));
        }
    });
    
    // Second pass: organize children under their parents
    items.forEach(item => {
        if (item.parent_id && itemMap.has(item.parent_id)) {
            const parent = itemMap.get(item.parent_id);
            parent.children.push(itemMap.get(item.id));
        }
    });
    
    // Return only top-level items
    return topLevelItems;
};

/**
 * Get user's navigation based on their job role and platform
 * @param {string} user_id - The user ID
 * @param {string} platform - Platform filter ('D' for Desktop, 'M' for Mobile)
 * @returns {Promise<Array>} Array of user's navigation items
 */
// Get user's navigation based on their job roles (supports multiple roles)
const navEnsureAt = new Map();
const NAV_ENSURE_TTL_MS = 10 * 60 * 1000;

const getUserNavigation = async (user_id, platform = 'D') => {
    try {
        // Get all user's job roles
        const dbPool = getDb();
        
        console.log(`[JobRoleNavModel] Getting navigation for user_id: ${user_id}, platform: ${platform}`);
        console.log(`[JobRoleNavModel] Using database pool: ${dbPool ? 'EXISTS' : 'NULL'}`);

        const userJobRoleQuery = await dbPool.query(
            `SELECT job_role_id FROM "tblUserJobRoles" 
             WHERE user_id = $1`,
            [user_id]
        );
        
        console.log(`[JobRoleNavModel] User job roles found: ${userJobRoleQuery.rows.length}`);
        
        if (userJobRoleQuery.rows.length === 0) {
            console.log(`[JobRoleNavModel] No job roles found for user ${user_id}`);
            return [];
        }
        
        const job_role_ids = userJobRoleQuery.rows.map(row => row.job_role_id);
        console.log(`[JobRoleNavModel] Job role IDs: ${job_role_ids.join(', ')}`);

        try {
            const orgRes = await dbPool.query(
                `SELECT org_id FROM "tblJobRoleNav"
                 WHERE job_role_id = ANY($1::text[]) AND org_id IS NOT NULL
                 LIMIT 1`,
                [job_role_ids],
            );
            const orgId = orgRes.rows[0]?.org_id;
            const ensuredAt = orgId ? navEnsureAt.get(orgId) : 0;
            const navAlreadyEnsured = ensuredAt && Date.now() - ensuredAt < NAV_ENSURE_TTL_MS;
            if (orgId && !navAlreadyEnsured) {
                await ensureMissingReportNav(dbPool, orgId, 'JobRoleNav');
                try {
                    await ensureUtilityNav(dbPool, orgId, 'JobRoleNav');
                } catch (utilityNavErr) {
                    console.warn(`[JobRoleNavModel] Utility nav ensure failed: ${utilityNavErr.message}`);
                }
                try {
                    await ensureConsumablesNav(dbPool, orgId, 'JobRoleNav');
                } catch (consumablesNavErr) {
                    console.warn(`[JobRoleNavModel] Consumables nav ensure failed: ${consumablesNavErr.message}`);
                }
                try {
                    await ensureInventoryNav(dbPool, orgId, 'JobRoleNav');
                } catch (inventoryNavErr) {
                    console.warn(`[JobRoleNavModel] Inventory nav ensure failed: ${inventoryNavErr.message}`);
                }
                navEnsureAt.set(orgId, Date.now());
            }
        } catch (reportNavErr) {
            console.warn(`[JobRoleNavModel] Missing report nav ensure failed: ${reportNavErr.message}`);
        }
        
        // Get navigation for all roles and combine permissions
        let navigation = await getCombinedNavigationStructure(job_role_ids, platform);
        console.log(`[JobRoleNavModel] Navigation items returned: ${navigation.length}`);

        if (job_role_ids.includes(SYSTEM_ADMIN_JOB_ROLE_ID)) {
            navigation = applyFullAccessToNavigationTree(navigation);
        }

        return ensureUsersInMasterData(
            ensureDefaultDashboardNav(navigation, platform),
        );
    } catch (error) {
        console.error(`[JobRoleNavModel] Error in getUserNavigation:`, error);
        throw error;
    }
};

// Get combined navigation structure for multiple job roles
const normalizeGroupLabel = (label) =>
    String(label || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Legacy group menu labels map to app_id for permission checks after nav-group migration. */
const GROUP_VIRTUAL_APP_IDS = {
    'admin settings': 'ADMINSETTINGS',
    'master data': 'MASTERDATA',
    reports: 'REPORTS',
    'asset assignment': 'ASSETASSIGNMENT',
    inspection: 'INSPECTION',
};

const hasDashboardInNav = (items) => {
    for (const item of items) {
        if (item.app_id === 'DASHBOARD') return true;
        if (item.children?.length && hasDashboardInNav(item.children)) return true;
    }
    return false;
};

/** Every authenticated user gets Dashboard in navigation unless already configured. */
const ensureDefaultDashboardNav = (navigation, platform = 'D') => {
    if (!Array.isArray(navigation) || hasDashboardInNav(navigation)) {
        return navigation;
    }

    return [
        {
            id: 'default-dashboard',
            combineKey: 'DASHBOARD',
            job_role_id: null,
            parent_id: null,
            app_id: 'DASHBOARD',
            label: 'Dashboard',
            is_group: false,
            seq: 0,
            access_level: 'A',
            mobile_desktop: platform,
            job_role_name: 'Default',
            roles: ['Default'],
            children: [],
        },
        ...navigation,
    ];
};

/** USERS app_id must display as "Users", not "User Roles". */
const normalizeUsersNavLabels = (items) => {
    if (!Array.isArray(items)) return items;
    return items.map((item) => {
        const next = {
            ...item,
            label: item.app_id === 'USERS' ? 'Users' : item.label,
        };
        if (item.children?.length) {
            next.children = normalizeUsersNavLabels(item.children);
        }
        return next;
    });
};

const flattenNavItems = (items, result = []) => {
    for (const item of items) {
        result.push(item);
        if (item.children?.length) flattenNavItems(item.children, result);
    }
    return result;
};

const isMasterDataGroup = (item) =>
    Boolean(
        item?.is_group &&
            (item.app_id === 'MASTERDATA' ||
                normalizeGroupLabel(item.label) === 'master data'),
    );

/** Ensure Users appears under Master Data when the role has USERS access. */
const ensureUsersInMasterData = (items) => {
    if (!Array.isArray(items) || !items.length) return items;

    const flat = flattenNavItems(items);
    const usersItem = flat.find((item) => item.app_id === 'USERS');
    if (!usersItem) return normalizeUsersNavLabels(items);

    const walk = (nodes) =>
        nodes.map((item) => {
            if (isMasterDataGroup(item)) {
                const children = normalizeUsersNavLabels(item.children || []);
                const hasUsers = children.some((child) => child.app_id === 'USERS');
                return {
                    ...item,
                    children: hasUsers
                        ? children
                        : [
                              ...children,
                              {
                                  ...usersItem,
                                  id: usersItem.id || 'default-users',
                                  app_id: 'USERS',
                                  label: 'Users',
                                  is_group: false,
                                  children: [],
                              },
                          ],
                };
            }
            if (item.children?.length) {
                return { ...item, children: walk(item.children) };
            }
            return item;
        });

    return walk(items);
};

const getCombineKey = (item) => {
    if (item.app_id != null && item.app_id !== '') {
        return String(item.app_id);
    }
    if (item.is_group) {
        const virtualAppId = GROUP_VIRTUAL_APP_IDS[normalizeGroupLabel(item.label)];
        if (virtualAppId) return virtualAppId;
        return `group:${normalizeGroupLabel(item.label)}`;
    }
    return `nav:${item.id}`;
};

const getCombinedNavigationStructure = async (job_role_ids, platform = 'D') => {
    try {
        // Get navigation items for all job roles
        const dbPool = getDb();
        
        console.log(`[JobRoleNavModel] Getting combined navigation for job_role_ids: ${job_role_ids.join(', ')}, platform: ${platform}`);

        const allNavigationItems = await dbPool.query(`
            SELECT 
                jrn.job_role_nav_id as id,
                jrn.job_role_id,
                jrn.parent_id,
                jrn.app_id,
                jrn.label,
                jrn.is_group,
                jrn.sequence as seq,
                jrn.access_level,
                jrn.mob_desk as mobile_desktop,
                jr.text as job_role_name
            FROM "tblJobRoleNav" jrn
            JOIN "tblJobRoles" jr ON jrn.job_role_id = jr.job_role_id
            WHERE jrn.job_role_id = ANY($1) 
            AND jrn.int_status = 1
            AND (jrn.mob_desk = $2 OR jrn.mob_desk IS NULL)
            ORDER BY jrn.sequence, jrn.label
        `, [job_role_ids, platform]);
        
        console.log(`[JobRoleNavModel] Navigation items from database: ${allNavigationItems.rows.length}`);

        const rows = allNavigationItems.rows;
        const rawIdToCombineKey = new Map();
        rows.forEach((item) => {
            rawIdToCombineKey.set(item.id, getCombineKey(item));
        });

        const resolveParentCombineKey = (parentId) => {
            if (!parentId) return null;
            return rawIdToCombineKey.get(parentId) || null;
        };

        const accessRank = { A: 3, D: 2, V: 1 };
        const combinedItems = {};

        rows.forEach((item) => {
            const combineKey = getCombineKey(item);
            const parentKey = resolveParentCombineKey(item.parent_id);
            const groupLabel = normalizeGroupLabel(item.label);
            const virtualAppId = item.is_group
                ? GROUP_VIRTUAL_APP_IDS[groupLabel] || null
                : item.app_id;

            if (!combinedItems[combineKey]) {
                combinedItems[combineKey] = {
                    id: item.id,
                    combineKey,
                    job_role_id: item.job_role_id,
                    parent_id: parentKey,
                    app_id: virtualAppId ?? item.app_id,
                    label: item.label,
                    is_group: item.is_group,
                    seq: item.seq,
                    access_level: item.access_level,
                    mobile_desktop: item.mobile_desktop,
                    job_role_name: item.job_role_name,
                    roles: [item.job_role_name],
                };
            } else {
                const currentAccess = combinedItems[combineKey].access_level;
                const newAccess = item.access_level;
                const currentRank = accessRank[currentAccess] || 0;
                const newRank = accessRank[newAccess] || 0;
                if (newRank > currentRank) {
                    combinedItems[combineKey].access_level = newAccess;
                }

                if (!combinedItems[combineKey].parent_id && parentKey) {
                    combinedItems[combineKey].parent_id = parentKey;
                }

                if (!combinedItems[combineKey].roles.includes(item.job_role_name)) {
                    combinedItems[combineKey].roles.push(item.job_role_name);
                }
            }
        });

        const navigationItems = Object.values(combinedItems).sort((a, b) => a.seq - b.seq);

        const itemMap = new Map();
        const topLevelItems = [];

        navigationItems.forEach((item) => {
            itemMap.set(item.combineKey, { ...item, children: [] });
        });

        navigationItems.forEach((item) => {
            const node = itemMap.get(item.combineKey);
            if (item.parent_id && itemMap.has(item.parent_id)) {
                itemMap.get(item.parent_id).children.push(node);
                return;
            }

            const rawRow = rows.find((row) => getCombineKey(row) === item.combineKey);
            if (rawRow?.parent_id) {
                const parentCombineKey = rawIdToCombineKey.get(rawRow.parent_id);
                if (parentCombineKey && itemMap.has(parentCombineKey)) {
                    itemMap.get(parentCombineKey).children.push(node);
                    return;
                }
            }

            topLevelItems.push(node);
        });

        return topLevelItems;
    } catch (error) {
        console.error('Error getting combined navigation structure:', error);
        return [];
    }
};

module.exports = {
    getNavigationByJobRole,
    getAllNavigationItems,
    createNavigationItem,
    updateNavigationItem,
    deleteNavigationItem,
    getNavigationStructure,
    getUserNavigation,
    getCombinedNavigationStructure
}; 