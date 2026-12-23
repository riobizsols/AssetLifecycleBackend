const fcmService = require('./fcmService');
const db = require('../config/db');
const { getDbFromContext } = require('../utils/dbContext');
const { normalizeWhatsAppPhone } = require('../utils/whatsappPhone');

// Helper to get database (tenant or default)
const getDb = () => getDbFromContext();

// Primary system administrator for the acceptance step after the Maintenance Manager.
const PRIMARY_SYSTEM_ADMIN_PHONE = '919677898085';

class WorkflowNotificationService {
    /**
     * Send push notification when new workflow maintenance schedule detail is created
     * @param {Object} detailData - The workflow detail data
     * @param {string} detailData.wfamsd_id - Workflow detail ID
     * @param {string} detailData.wfamsh_id - Workflow header ID
     * @param {string} detailData.job_role_id - Job role ID
     * @param {string} detailData.status - Status (AP, IN, etc.)
     * @param {string} detailData.sequence - Sequence number
     * @param {string} detailData.org_id - Organization ID
     */
    async notifyNewWorkflowDetail(detailData) {
        try {
            const { wfamsd_id, wfamsh_id, job_role_id, status, sequence, org_id } = detailData;

            // Only send notifications for approval pending status
            if (status !== 'AP') {
                console.log(`Skipping notification for wfamsd_id ${wfamsd_id} - status is ${status}, not AP`);
                return { success: true, reason: 'Status not AP' };
            }

            // Get workflow header information for context
            const workflowInfo = await this.getWorkflowInfo(wfamsh_id, org_id);
            if (!workflowInfo) {
                console.log(`No workflow info found for wfamsh_id ${wfamsh_id}`);
                return { success: false, reason: 'Workflow info not found' };
            }

            // Get job role information
            const jobRoleInfo = await this.getJobRoleInfo(job_role_id);
            if (!jobRoleInfo) {
                console.log(`No job role info found for job_role_id ${job_role_id}`);
                return { success: false, reason: 'Job role info not found' };
            }

            const createdBy = String(detailData.created_by || '').trim().toUpperCase();
            const notesText = String(detailData.notes || '').toLowerCase();
            const isCbm =
                createdBy === 'CBM' ||
                notesText.includes('cbm') ||
                notesText.includes('condition based');

            // Prepare notification data (CBM uses same mobile type: workflow_approval)
            const notificationData = {
                jobRoleId: job_role_id,
                title: isCbm
                    ? 'Condition Based Maintenance Approval'
                    : 'New Maintenance Approval Required',
                body: isCbm
                    ? `Condition-based maintenance for "${workflowInfo.asset_name}" needs approval. Open the app to review.`
                    : `Asset "${workflowInfo.asset_name}" requires maintenance approval. Please review and approve.`,
                data: {
                    wfamsd_id: wfamsd_id || '',
                    wfamsh_id: wfamsh_id || '',
                    asset_id: workflowInfo.asset_id || '',
                    asset_name: workflowInfo.asset_name || '',
                    branch_id: workflowInfo.branch_id || '',
                    planned_date: workflowInfo.pl_sch_date ? new Date(workflowInfo.pl_sch_date).toISOString() : '',
                    job_role: jobRoleInfo?.text || '',
                    sequence: sequence ? sequence.toString() : '',
                    notification_type: 'workflow_approval',
                    source: isCbm ? 'cbm' : 'maintenance',
                },
                notificationType: 'workflow_approval',
                branchId: workflowInfo.branch_id || null
            };

            // First approval step notifies the respective branch role.
            // After that approver accepts, the next JR001 step notifies the primary system administrator.
            const result = await this.sendApprovalStepNotification({
                notificationData,
                jobRoleId: job_role_id,
                wfamshId: wfamsh_id,
                sequence,
                orgId: org_id,
            });
            const adminResult = result.adminResult || null;

            console.log(`Workflow notification sent for wfamsd_id ${wfamsd_id}:`, {
                jobRoleId: job_role_id,
                jobRoleName: jobRoleInfo.text,
                assetName: workflowInfo.asset_name,
                branchId: workflowInfo.branch_id || null,
                totalUsers: result.totalUsers,
                successCount: result.successCount,
                failureCount: result.failureCount,
                adminResult,
            });

            return { ...result, adminResult };

        } catch (error) {
            console.error('Error sending workflow notification:', error);
            throw error;
        }
    }

    /**
     * Send push notification when new inspection workflow detail is created/activated
     * @param {Object} detailData
     */
    async notifyNewInspectionDetail(detailData) {
        try {
            const { wfaiisd_id, wfaiish_id, job_role_id, status, sequence, org_id } = detailData;

            if (status !== 'AP') {
                 console.log(`Skipping notification for inspection ${wfaiisd_id} - status is ${status}, not AP`);
                 return { success: true, reason: 'Status not AP' };
            }

            // Get workflow header information
            const workflowInfo = await this.getInspectionWorkflowInfo(wfaiish_id, org_id);
            if (!workflowInfo) {
                console.log(`No workflow info found for inspection ${wfaiish_id}`);
                return { success: false, reason: 'Workflow info not found' };
            }

            // Get job role information
            const jobRoleInfo = await this.getJobRoleInfo(job_role_id);
            if (!jobRoleInfo) {
                console.log(`No job role info found for job_role_id ${job_role_id}`);
                return { success: false, reason: 'Job role info not found' };
            }

            // Prepare notification data
            const notificationData = {
                title: 'New Inspection Approval Required',
                body: `Asset "${workflowInfo.asset_name}" requires inspection approval. Please review.`,
                data: {
                    wfaiisd_id: wfaiisd_id || '',
                    wfaiish_id: wfaiish_id || '',
                    asset_id: workflowInfo.asset_id || '',
                    asset_name: workflowInfo.asset_name || '',
                    planned_date: workflowInfo.pl_sch_date ? new Date(workflowInfo.pl_sch_date).toISOString() : '',
                    job_role_name: jobRoleInfo.text || '',
                    sequence: sequence ? sequence.toString() : '',
                    branch_id: workflowInfo.branch_id || '',
                    notification_type: 'inspection_approval'
                },
                jobRoleId: job_role_id,
                notificationType: 'inspection_approval',
                branchId: workflowInfo.branch_id || null
            };

            // Send to users with this role in the asset's branch
            const result = await fcmService.sendNotificationToRole(notificationData);
            console.log(`Inspection notification sent for ${wfaiisd_id}:`, {
                jobRoleId: job_role_id,
                totalUsers: result.totalUsers,
                successCount: result.successCount
            });
            return result;

        } catch (error) {
            console.error('Error sending inspection notification:', error);
            // Don't throw, just log
            return { success: false, error: error.message };
        }
    }

    /**
     * Notify the assigned technician that an inspection is ready to fill on mobile.
     */
    async notifyInspectionDue({ ais_id, emp_int_id, asset_id, asset_name, org_id }) {
        try {
            if (!emp_int_id || !ais_id) {
                return { success: true, reason: 'No assigned technician' };
            }

            const userResult = await getDb().query(
                `SELECT user_id FROM "tblUsers"
                 WHERE emp_int_id = $1 AND org_id = $2 AND int_status = 1
                 LIMIT 1`,
                [emp_int_id, org_id]
            );
            if (!userResult.rows.length) {
                console.log(`No user found for inspection technician ${emp_int_id}`);
                return { success: false, reason: 'Technician user not found' };
            }

            let assetLabel = asset_name || asset_id || 'asset';
            if (!asset_name && asset_id) {
                try {
                    const assetRes = await getDb().query(
                        `SELECT at.text as asset_name
                         FROM "tblAssets" a
                         LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
                         WHERE a.asset_id = $1 AND a.org_id = $2
                         LIMIT 1`,
                        [asset_id, org_id]
                    );
                    if (assetRes.rows[0]?.asset_name) {
                        assetLabel = assetRes.rows[0].asset_name;
                    }
                } catch (err) {
                    console.warn('Could not resolve asset name for inspection due notification:', err.message);
                }
            }

            const result = await fcmService.sendNotificationToUser({
                userId: userResult.rows[0].user_id,
                title: 'Inspection Due',
                body: `Asset "${assetLabel}" is ready for inspection. Open the app to fill the checklist.`,
                data: {
                    ais_id: String(ais_id),
                    asset_id: String(asset_id || ''),
                    notification_type: 'inspection_due',
                    screen: 'InspectionExecution',
                },
                notificationType: 'inspection_due',
            });
            console.log(`Inspection due notification sent for ${ais_id} to ${emp_int_id}:`, result);
            return result;
        } catch (error) {
            console.error('Error sending inspection due notification:', error);
            return { success: false, error: error.message };
        }
    }

    /**
     * Get inspection workflow header information
     */
    async getInspectionWorkflowInfo(wfaiish_id, org_id) {
        try {
            const query = `
                SELECT 
                    h.wfaiish_id,
                    h.asset_id,
                    h.pl_sch_date,
                    h.status,
                    a.branch_id,
                    ast.text as asset_name
                FROM "tblWFAATInspSch_H" h
                INNER JOIN "tblAssets" a ON h.asset_id = a.asset_id
                INNER JOIN "tblAssetTypes" ast ON a.asset_type_id = ast.asset_type_id
                WHERE h.wfaiish_id = $1 AND h.org_id = $2
            `;
            const result = await getDb().query(query, [wfaiish_id, org_id]);
            return result.rows[0];
        } catch (error) {
            console.error('Error getting inspection workflow info:', error);
            return null;
        }
    }

    /**
     * Notify previous approver that rejection reverted the workflow
     */
    async notifyInspectionRejectionReverted(data) {
        try {
             const { wfaiisd_id, wfaiish_id, job_role_id, org_id, rejection_reason } = data;
             
             // Get workflow header information
            const workflowInfo = await this.getInspectionWorkflowInfo(wfaiish_id, org_id);
            if (!workflowInfo) return { success: false };

            const jobRoleInfo = await this.getJobRoleInfo(job_role_id);
             
             const notificationData = {
                title: 'Inspection Returned for Review',
                body: `An inspection for "${workflowInfo.asset_name}" you approved has been rejected by the next approver. Reason: ${rejection_reason}`,
                data: {
                    wfaiisd_id: wfaiisd_id || '',
                    wfaiish_id: wfaiish_id || '',
                    asset_name: workflowInfo.asset_name || '',
                    notification_type: 'inspection_returned',
                    branch_id: workflowInfo.branch_id || ''
                },
                jobRoleId: job_role_id, // Send to this role
                notificationType: 'inspection_returned',
                branchId: workflowInfo.branch_id || null
             };
             
             const result = await fcmService.sendNotificationToRole(notificationData);
             console.log(`Rejection notification sent to previous approver role ${job_role_id}`);
             return result;

        } catch (error) {
            console.error('Error sending inspection rejection notification:', error);
             return { success: false, error: error.message };
        }
    }

    /**
     * Get workflow header information
     * @param {string} wfamsh_id - Workflow header ID
     * @param {string} org_id - Organization ID
     */
    async resolvePrimarySystemAdmin(orgId) {
        if (!orgId) return null;
        const result = await getDb().query(
            `SELECT DISTINCT u.user_id, u.whatsapp_phone, u.phone, e.phone_number
               FROM "tblUsers" u
               JOIN "tblUserJobRoles" ujr ON ujr.user_id = u.user_id
               LEFT JOIN "tblEmployees" e ON e.emp_int_id = u.emp_int_id
              WHERE u.org_id = $1
                AND ujr.job_role_id = 'JR001'
                AND COALESCE(u.int_status, 1) = 1`,
            [orgId],
        );
        return result.rows.find((row) => {
            const phones = [row.whatsapp_phone, row.phone, row.phone_number];
            return phones.some((phone) => normalizeWhatsAppPhone(phone) === PRIMARY_SYSTEM_ADMIN_PHONE);
        }) || null;
    }

    async hasEarlierWorkflowStep(wfamshId, sequence, orgId) {
        if (!wfamshId || sequence == null || sequence === '' || !orgId) return false;
        const result = await getDb().query(
            `SELECT 1
               FROM "tblWFAssetMaintSch_D"
              WHERE wfamsh_id = $1
                AND org_id = $2
                AND sequence < $3
              LIMIT 1`,
            [wfamshId, orgId, Number(sequence)],
        );
        return result.rows.length > 0;
    }

    async sendApprovalStepNotification({ notificationData, jobRoleId, wfamshId, sequence, orgId }) {
        const isAdminStep = String(jobRoleId || '').trim().toUpperCase() === 'JR001';
        const followUpAdminStep = isAdminStep && await this.hasEarlierWorkflowStep(wfamshId, sequence, orgId);
        if (!followUpAdminStep) {
            return fcmService.sendNotificationToRole(notificationData);
        }

        const primaryAdmin = await this.resolvePrimarySystemAdmin(orgId);
        if (!primaryAdmin?.user_id) {
            console.warn(`Primary system administrator ${PRIMARY_SYSTEM_ADMIN_PHONE} was not found for org ${orgId}`);
            return fcmService.sendNotificationToRole(notificationData);
        }

        const sendResult = await fcmService.sendNotificationToUser({
            userId: primaryAdmin.user_id,
            title: notificationData.title,
            body: notificationData.body,
            data: {
                ...notificationData.data,
                source: notificationData.data?.source || 'maintenance',
            },
            notificationType: notificationData.notificationType,
        });
        console.log(`Primary system administrator notification for ${wfamshId}:`, {
            userId: primaryAdmin.user_id,
            success: !!sendResult?.success,
            whatsapp: sendResult?.whatsapp?.success || false,
        });
        return {
            success: !!sendResult?.success,
            totalUsers: 1,
            successCount: sendResult?.success ? 1 : 0,
            failureCount: sendResult?.success ? 0 : 1,
            adminResult: {
                userId: primaryAdmin.user_id,
                phone: PRIMARY_SYSTEM_ADMIN_PHONE,
                success: !!sendResult?.success,
            },
            results: [sendResult],
        };
    }

    async getWorkflowInfo(wfamsh_id, org_id) {
        try {
            const query = `
                SELECT 
                    wfh.wfamsh_id,
                    wfh.asset_id,
                    wfh.pl_sch_date,
                    wfh.status,
                    a.text as asset_name,
                    a.asset_type_id,
                    a.branch_id,
                    at.text as asset_type_name
                FROM "tblWFAssetMaintSch_H" wfh
                INNER JOIN "tblAssets" a ON wfh.asset_id = a.asset_id
                LEFT JOIN "tblAssetTypes" at ON a.asset_type_id = at.asset_type_id
                WHERE wfh.wfamsh_id = $1 AND wfh.org_id = $2
            `;
            
            const dbPool = getDb();
            const result = await dbPool.query(query, [wfamsh_id, org_id]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error getting workflow info:', error);
            throw error;
        }
    }

    /**
     * Get job role information
     * @param {string} job_role_id - Job role ID
     */
    async getJobRoleInfo(job_role_id) {
        try {
            const query = `
                SELECT job_role_id, text, job_function
                FROM "tblJobRoles"
                WHERE job_role_id = $1 AND int_status = 1
            `;
            
            const dbPool = getDb();
            const result = await dbPool.query(query, [job_role_id]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Error getting job role info:', error);
            throw error;
        }
    }

    /**
     * Send notification for breakdown workflow details
     * @param {Object} detailData - The workflow detail data
     * @param {string} breakdownInfo - Breakdown information
     */
    async notifyBreakdownWorkflowDetail(detailData, breakdownInfo) {
        try {
            const { wfamsd_id, wfamsh_id, job_role_id, status, sequence, org_id } = detailData;

            // Only send notifications for approval pending status
            if (status !== 'AP') {
                console.log(`Skipping breakdown notification for wfamsd_id ${wfamsd_id} - status is ${status}, not AP`);
                return { success: true, reason: 'Status not AP' };
            }

            // Get workflow header information for context
            const workflowInfo = await this.getWorkflowInfo(wfamsh_id, org_id);
            if (!workflowInfo) {
                console.log(`No workflow info found for wfamsh_id ${wfamsh_id}`);
                return { success: false, reason: 'Workflow info not found' };
            }

            // Get job role information
            const jobRoleInfo = await this.getJobRoleInfo(job_role_id);
            if (!jobRoleInfo) {
                console.log(`No job role info found for job_role_id ${job_role_id}`);
                return { success: false, reason: 'Job role info not found' };
            }

            // Prepare notification data for breakdown
            const notificationData = {
                jobRoleId: job_role_id,
                title: 'Urgent: Asset Breakdown Approval Required',
                body: `Asset "${workflowInfo.asset_name}" has reported a breakdown and requires urgent maintenance approval.`,
                data: {
                    wfamsd_id: wfamsd_id || '',
                    wfamsh_id: wfamsh_id || '',
                    asset_id: workflowInfo.asset_id || '',
                    asset_name: workflowInfo.asset_name || '',
                    branch_id: workflowInfo.branch_id || '',
                    planned_date: workflowInfo.pl_sch_date ? new Date(workflowInfo.pl_sch_date).toISOString() : '',
                    job_role: jobRoleInfo?.text || '',
                    sequence: sequence ? sequence.toString() : '',
                    breakdown_info: breakdownInfo || '',
                    notification_type: 'breakdown_approval'
                },
                notificationType: 'breakdown_approval',
                branchId: workflowInfo.branch_id || null
            };

            // First approval step notifies the respective branch role.
            // After that approver accepts, the next JR001 step notifies the primary system administrator.
            const result = await this.sendApprovalStepNotification({
                notificationData,
                jobRoleId: job_role_id,
                wfamshId: wfamsh_id,
                sequence,
                orgId: org_id,
            });

            console.log(`Breakdown workflow notification sent for wfamsd_id ${wfamsd_id}:`, {
                jobRoleId: job_role_id,
                jobRoleName: jobRoleInfo.text,
                assetName: workflowInfo.asset_name,
                totalUsers: result.totalUsers,
                successCount: result.successCount,
                failureCount: result.failureCount
            });

            return result;

        } catch (error) {
            console.error('Error sending breakdown workflow notification:', error);
            throw error;
        }
    }

    /**
     * Send notification when a rejection causes workflow to revert to previous approver
     * This is used when a second-level user rejects and the first-level user needs to re-approve
     * @param {Object} detailData - The workflow detail data
     * @param {string} detailData.wfamsd_id - Workflow detail ID (previous approver)
     * @param {string} detailData.wfamsh_id - Workflow header ID
     * @param {string} detailData.job_role_id - Job role ID (previous approver role)
     * @param {string} detailData.status - Status (should be 'AP')
     * @param {string} detailData.sequence - Sequence number
     * @param {string} detailData.org_id - Organization ID
     * @param {string} detailData.asset_name - Asset name
     * @param {string} detailData.asset_id - Asset ID
     * @param {string} detailData.rejection_reason - Reason for rejection
     * @param {string} detailData.rejected_by_role - Role name of user who rejected
     */
    async notifyRejectionReverted(detailData) {
        try {
            const { 
                wfamsd_id, 
                wfamsh_id, 
                job_role_id, 
                status, 
                sequence, 
                org_id,
                asset_name,
                asset_id,
                rejection_reason,
                rejected_by_role
            } = detailData;

            // Only send notifications for approval pending status (reverted back)
            if (status !== 'AP') {
                console.log(`Skipping rejection reversion notification for wfamsd_id ${wfamsd_id} - status is ${status}, not AP`);
                return { success: true, reason: 'Status not AP' };
            }

            const workflowInfo = await this.getWorkflowInfo(wfamsh_id, org_id);
            const assetBranchId = workflowInfo?.branch_id || null;

            // Get job role information
            const jobRoleInfo = await this.getJobRoleInfo(job_role_id);
            if (!jobRoleInfo) {
                console.log(`No job role info found for job_role_id ${job_role_id}`);
                return { success: false, reason: 'Job role info not found' };
            }

            // Prepare notification data with rejection/reversion context
            const notificationData = {
                jobRoleId: job_role_id,
                title: 'Maintenance Request Rejected - Re-approval Required',
                body: `The maintenance request for asset "${asset_name}" was rejected by ${rejected_by_role}. Your previous approval has been reverted. Please review and re-approve. ${rejection_reason ? `Reason: ${rejection_reason}` : ''}`,
                data: {
                    wfamsd_id: wfamsd_id || '',
                    wfamsh_id: wfamsh_id || '',
                    asset_id: asset_id || '',
                    asset_name: asset_name || '',
                    branch_id: assetBranchId || '',
                    job_role: jobRoleInfo?.text || '',
                    sequence: sequence ? sequence.toString() : '',
                    rejection_reason: rejection_reason || '',
                    rejected_by_role: rejected_by_role || '',
                    is_reversion: 'true',
                    notification_type: 'workflow_rejection_reverted'
                },
                notificationType: 'workflow_rejection_reverted',
                branchId: assetBranchId
            };

            // Send notification to users with this job role in the asset's branch
            const result = await fcmService.sendNotificationToRole(notificationData);

            console.log(`Rejection reversion notification sent for wfamsd_id ${wfamsd_id}:`, {
                jobRoleId: job_role_id,
                jobRoleName: jobRoleInfo.text,
                assetName: asset_name,
                rejectedByRole: rejected_by_role,
                totalUsers: result.totalUsers,
                successCount: result.successCount,
                failureCount: result.failureCount
            });

            return result;

        } catch (error) {
            console.error('Error sending rejection reversion notification:', error);
            throw error;
        }
    }

    /**
     * Initialize default notification preferences for workflow notifications
     * @param {string} userId - User ID
     */
    async initializeWorkflowNotificationPreferences(userId) {
        try {
            const notificationTypes = [
                'workflow_approval',
                'breakdown_approval',
                'workflow_rejection_reverted',
                'inspection_approval',
                'inspection_due',
                'inspection_rejection'
            ];

            for (const notificationType of notificationTypes) {
                // Check if preference already exists
                const checkQuery = `
                    SELECT preference_id FROM "tblNotificationPreferences"
                    WHERE user_id = $1 AND notification_type = $2
                `;
                const dbPool = getDb();
                const existing = await dbPool.query(checkQuery, [userId, notificationType]);

                if (existing.rows.length === 0) {
                    // Insert default preference
                    const preferenceId = 'PREF' + Math.random().toString(36).substr(2, 15).toUpperCase();
                    const insertQuery = `
                        INSERT INTO "tblNotificationPreferences" (
                            preference_id, user_id, notification_type, 
                            is_enabled, email_enabled, push_enabled
                        ) VALUES ($1, $2, $3, true, true, true)
                    `;
                    await dbPool.query(insertQuery, [preferenceId, userId, notificationType]);
                    console.log(`Initialized notification preference for user ${userId}, type ${notificationType}`);
                }
            }
        } catch (error) {
            console.error('Error initializing workflow notification preferences:', error);
            throw error;
        }
    }
}

// Create singleton instance
const workflowNotificationService = new WorkflowNotificationService();

module.exports = workflowNotificationService;
