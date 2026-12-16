const model = require("../models/employeeModel");
const assignmentCache = require("../utils/assignmentCache");
const operationalCache = require('../utils/operationalCache');
const userJobRoleModel = require("../models/userJobRoleModel");
const { sendWelcomeEmail, sendRoleAssignmentEmail } = require("../utils/mailer");
const { getDbFromContext } = require("../utils/dbContext");
const fcmService = require("../services/fcmService");

// Helper function to get organization name from employee's department
const getOrganizationNameFromEmployee = async (emp_int_id) => {
    try {
        const dbPool = getDbFromContext();
        const result = await dbPool.query(`
            SELECT o.text as org_name 
            FROM "tblEmployees" e
            JOIN "tblDepartments" d ON e.dept_id = d.dept_id
            JOIN "tblOrgs" o ON d.org_id = o.org_id
            WHERE e.emp_int_id = $1
        `, [emp_int_id]);
        return result.rows[0]?.org_name || 'Organization';
    } catch (error) {
        console.error('Error fetching organization name from employee:', error);
        return 'Organization';
    }
};

// GET /api/employees - Get all employees
const getAllEmployees = async (req, res) => {
    try {
        const { getEffectiveListContext } = require('../utils/acmAccess');
        const { orgId, branchId, deptId, hasSuperAccess, branchIds, deptIds } = getEffectiveListContext(req);
        const { data: rows } = await operationalCache.cachedList(
            req,
            'employees',
            'list',
            async () => {
                const result = await model.getAllEmployees(orgId, branchId, deptId, hasSuperAccess, {
                  branchIds,
                  deptIds,
                });
                return result.rows;
            },
        );
        res.status(200).json(rows);
    } catch (err) {
        console.error("Error fetching employees:", err);
        res.status(500).json({ error: "Failed to fetch employees" });
    }
};

// GET /api/employees/:id - Get employee by ID
const getEmployeeById = async (req, res) => {
    try {
        const { id } = req.params;
        const result = await model.getEmployeeById(id);
        
        if (result.rows.length === 0) {
            return res.status(404).json({ error: "Employee not found" });
        }
        
        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error("Error fetching employee:", err);
        res.status(500).json({ error: "Failed to fetch employee" });
    }
};

// GET /api/employees/department/:dept_id - Get employees by department
const getEmployeesByDepartment = async (req, res) => {
    try {
        const { dept_id } = req.params;
        const cacheKey = assignmentCache.scopeKey(req, 'assignment', 'employees', dept_id);
        const { data } = await assignmentCache.getOrSet(
            cacheKey,
            assignmentCache.getTtlMs(),
            async () => {
                const result = await model.getEmployeesByDepartment(dept_id);
                return result.rows;
            },
        );
        res.status(200).json(data);
    } catch (err) {
        console.error("Error fetching employees by department:", err);
        res.status(500).json({ error: "Failed to fetch employees by department" });
    }
};

// GET /api/employees/with-roles - Get all employees with their current job roles
const getAllEmployeesWithJobRoles = async (req, res) => {
    try {
        const result = await model.getAllEmployeesWithJobRoles();
        res.status(200).json(result.rows);
    } catch (err) {
        console.error("Error fetching employees with job roles:", err);
        res.status(500).json({ error: "Failed to fetch employees with job roles" });
    }
};

// PUT /api/employees/:emp_int_id/status - Update employee status (block/unblock)
const updateEmployeeStatus = async (req, res) => {
    try {
        const { emp_int_id } = req.params;
        const { int_status } = req.body || {};
        const changed_by = req.user?.user_id || 'SYSTEM';

        if (!emp_int_id) {
            return res.status(400).json({
                success: false,
                error: 'Employee ID is required'
            });
        }

        if (int_status === undefined || int_status === null) {
            return res.status(400).json({
                success: false,
                error: 'int_status is required'
            });
        }

        const updated = await model.updateEmployeeStatus(emp_int_id, int_status, changed_by);

        if (!updated) {
            return res.status(404).json({
                success: false,
                error: 'Employee not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Employee status updated successfully',
            data: updated
        });
        operationalCache.invalidateOrgCaches(req.user?.org_id).catch(() => {});
    } catch (err) {
        console.error('Error updating employee status:', err);
        res.status(500).json({
            success: false,
            error: 'Failed to update employee status'
        });
    }
};

// PUT /api/employees/:emp_int_id - Update employee profile fields
const updateEmployee = async (req, res) => {
    try {
        const { emp_int_id } = req.params;
        const changed_by = req.user?.user_id || 'SYSTEM';
        const fields = req.body || {};

        if (!emp_int_id) {
            return res.status(400).json({
                success: false,
                error: 'Employee ID is required',
            });
        }

        const updated = await model.updateEmployee(emp_int_id, fields, changed_by);
        if (!updated) {
            return res.status(404).json({
                success: false,
                error: 'Employee not found or nothing to update',
            });
        }

        res.status(200).json({
            success: true,
            message: 'Employee updated successfully',
            data: updated,
        });
        operationalCache.invalidateOrgCaches(req.user?.org_id).catch(() => {});
    } catch (err) {
        console.error('Error updating employee:', err);
        if (err.code === 'EMAIL_MUST_BE_DOT_COM') {
            return res.status(400).json({
                success: false,
                error: err.message,
                code: err.code,
            });
        }
        if (err.code === 'EMAIL_ALREADY_EXISTS') {
            return res.status(409).json({
                success: false,
                error: err.message,
                code: err.code,
            });
        }
        res.status(500).json({
            success: false,
            error: 'Failed to update employee',
            details: err.message,
        });
    }
};

// PUT /api/employees/:emp_int_id - Assign role to employee
const assignRoleToEmployee = async (req, res) => {
    try {
        const { emp_int_id } = req.params;
        const { job_role_ids } = req.body; // Changed to accept array of role IDs
        const assigned_by = req.user?.user_id || 'SYSTEM';

        if (!job_role_ids || !Array.isArray(job_role_ids) || job_role_ids.length === 0) {
            return res.status(400).json({ 
                success: false, 
                error: "job_role_ids array is required and must not be empty" 
            });
        }

        // Check if employee already has a user account (including temporarily inactive accounts).
        const existingUser = await userJobRoleModel.getEmployeeUserAccount(emp_int_id);
        
        let user_id;
        let newUser = null; // Initialize newUser variable
        if (existingUser) {
            user_id = existingUser.user_id;
            if (Number(existingUser.int_status) !== 1) {
                await userJobRoleModel.reactivateUser(user_id, assigned_by);
            }
            await userJobRoleModel.consolidateEmployeeUserAccounts(
                emp_int_id,
                user_id,
                assigned_by,
            );
            console.log(`Employee ${emp_int_id} already exists in tblUsers with user_id: ${user_id}`);
        } else {
            // Employee doesn't exist in tblUsers, create new user
            const org_id = req.user?.org_id;
            if (!org_id) {
                return res.status(400).json({
                    success: false,
                    error: "Organization ID is required to create user"
                });
            }
            newUser = await userJobRoleModel.createUserForEmployee(emp_int_id, null, assigned_by, org_id);
            user_id = newUser.user_id;
            console.log(`Created new user for employee ${emp_int_id} with user_id: ${user_id}`);
        }

        // Remove stale primary role on tblUsers that is not in tblUserJobRoles.
        // Old COALESCE logic left these behind and getUserRoles UNION treated them as
        // an extra automatically-assigned role.
        await userJobRoleModel.clearOrphanPrimaryJobRole(user_id, assigned_by);

        // Check for existing roles to avoid duplicates
        const existingRoles = await userJobRoleModel.getEmployeeJobRoles(emp_int_id);
        const existingRoleIds = existingRoles.map(role => role.job_role_id);

        // Deduplicate incoming ids and ignore empties
        const requestedRoleIds = [...new Set(
            (job_role_ids || []).map((id) => String(id || '').trim()).filter(Boolean),
        )];
        
        // Filter out roles that are already assigned
        const newRoleIds = requestedRoleIds.filter(roleId => !existingRoleIds.includes(roleId));
        
        if (newRoleIds.length === 0) {
            return res.status(400).json({
                success: false,
                error: "All selected roles are already assigned to this employee"
            });
        }

        // Assign all new roles to the user
        // The assignJobRole function will set tblUsers.job_role_id to the latest assigned role
        // This allows users to have multiple roles while maintaining a primary role
        const roleAssignments = [];
        for (const job_role_id of newRoleIds) {
            const roleAssignment = await userJobRoleModel.assignJobRole(user_id, job_role_id, assigned_by);
            roleAssignments.push(roleAssignment);
        }

        // Get role details for email
        const dbPool = getDbFromContext();

        const roleDetails = await dbPool.query(
            `SELECT job_role_id, text as job_role_name 
             FROM "tblJobRoles" 
             WHERE job_role_id = ANY($1)`,
            [newRoleIds]
        );

        // Get user details for email
        const userDetails = await dbPool.query(
            `SELECT user_id, full_name, email 
             FROM "tblUsers" 
             WHERE user_id = $1`,
            [user_id]
        );

        // Get organization name from employee's department
        const orgName = await getOrganizationNameFromEmployee(emp_int_id);

        // Send response immediately
        res.status(200).json({
            success: true,
            message: `Successfully assigned ${roleAssignments.length} role(s)`,
            data: roleAssignments,
            assignedRoles: newRoleIds,
            skippedRoles: requestedRoleIds.filter(roleId => existingRoleIds.includes(roleId)),
            action: existingUser ? 'roles_added' : 'user_created_and_roles_added'
        });

        operationalCache.invalidateOrgCaches(req.user?.org_id).catch(() => {});

        // Send email notification asynchronously (non-blocking)
        setImmediate(async () => {
            try {
                console.log('📧 Preparing to send email notification...');
                console.log('📧 Existing user:', existingUser);
                console.log('📧 User details:', userDetails.rows[0]);
                console.log('📧 Role details:', roleDetails.rows);
                console.log('📧 Organization name:', orgName);
                console.log('📧 New user object:', newUser);
                
                if (existingUser) {
                    // Existing user - send role assignment email
                    console.log('📧 Sending role assignment email...');
                    const emailResult = await sendRoleAssignmentEmail(userDetails.rows[0], roleDetails.rows, orgName);
                    console.log('📧 Role assignment email result:', emailResult);
                    const roleUserId = userDetails.rows[0]?.user_id || existingUser.user_id;
                    if (roleUserId) {
                        const roleNames = (roleDetails.rows || [])
                            .map((r) => r.job_role_name || r.text)
                            .filter(Boolean)
                            .join(', ');
                        await fcmService.sendNotificationToUser({
                            userId: roleUserId,
                            title: 'Role assigned',
                            body: roleNames
                                ? `You have been assigned: ${roleNames}`
                                : `You have been assigned a new role in ${orgName}`,
                            data: {
                                user_name: userDetails.rows[0]?.full_name || '',
                                detail: roleNames || orgName,
                                type: 'role_assigned',
                            },
                            notificationType: 'role_assigned',
                        });
                    }
                } else {
                    // New user - send welcome email with credentials and roles
                    console.log('📧 Sending welcome email...');
                    if (newUser && newUser.generatedPassword) {
                        const userData = {
                            ...userDetails.rows[0],
                            generatedPassword: newUser.generatedPassword
                        };
                        console.log('📧 User data for welcome email:', userData);
                        const emailResult = await sendWelcomeEmail(userData, roleDetails.rows, orgName);
                        console.log('📧 Welcome email result:', emailResult);
                        const accountUserId = userData.user_id || newUser.user_id;
                        if (accountUserId) {
                            await fcmService.sendNotificationToUser({
                                userId: accountUserId,
                                title: 'ALM account created',
                                body: `Your ALM account for ${orgName} has been created.`,
                                data: {
                                    user_name: userData.full_name || '',
                                    name: userData.full_name || '',
                                    detail: orgName,
                                    type: 'account',
                                },
                                notificationType: 'account',
                            });
                        }
                    } else {
                        console.log('❌ No newUser or generatedPassword found, cannot send welcome email');
                    }
                }
            } catch (emailError) {
                console.error('❌ Email sending failed:', emailError);
                // Don't fail the request if email fails
            }
        });

    } catch (err) {
        console.error("Error assigning role to employee:", err);
        console.error("Error stack:", err.stack);
        res.status(500).json({ 
            success: false,
            error: "Failed to assign role to employee",
            details: err.message || "Internal server error"
        });
    }
};

// GET /api/users/:user_id/roles - Get all roles for a specific user
const getUserRoles = async (req, res) => {
    try {
        const { user_id } = req.params;
        
        if (!user_id) {
            return res.status(400).json({
                success: false,
                error: "user_id is required"
            });
        }
        
        const roles = await userJobRoleModel.getUserRoles(user_id);
        
        res.status(200).json({
            success: true,
            data: roles
        });
    } catch (error) {
        console.error("Error fetching user roles:", error);
        res.status(500).json({
            success: false,
            error: "Failed to fetch user roles"
        });
    }
};

// DELETE /api/users/:user_id/roles/:user_job_role_id - Delete a specific role assignment
const deleteUserRole = async (req, res) => {
    try {
        const { user_id, user_job_role_id } = req.params;
        const changed_by = req.user?.user_id || 'SYSTEM';
        
        if (!user_id || !user_job_role_id) {
            return res.status(400).json({
                success: false,
                error: "user_id and user_job_role_id are required"
            });
        }
        
        // Delete the role assignment
        const deletedRole = await userJobRoleModel.deleteUserRole(user_job_role_id);
        
        // Check if user has any remaining roles
        const roleCount = await userJobRoleModel.getUserRoleCount(user_id);
        
        if (roleCount === 0) {
            await userJobRoleModel.syncPrimaryJobRole(user_id, changed_by);
            console.log(`User ${user_id} has no remaining roles; kept account active for reassignment`);
        }
        
        res.status(200).json({
            success: true,
            message: "Role deleted successfully",
            data: deletedRole,
            userDeactivated: false,
        });
        operationalCache.invalidateOrgCaches(req.user?.org_id).catch(() => {});
    } catch (error) {
        console.error("Error deleting user role:", error);
        res.status(500).json({
            success: false,
            error: "Failed to delete user role"
        });
    }
};

// PUT /api/users/:user_id/roles/:user_job_role_id - Update a specific role assignment
const updateUserRole = async (req, res) => {
    try {
        const { user_id, user_job_role_id } = req.params;
        const { job_role_id } = req.body;
        const changed_by = req.user?.user_id || 'SYSTEM';
        
        if (!user_id || !user_job_role_id || !job_role_id) {
            return res.status(400).json({
                success: false,
                error: "user_id, user_job_role_id, and job_role_id are required"
            });
        }
        
        // Update the role assignment
        const updatedRole = await userJobRoleModel.updateUserRole(user_job_role_id, job_role_id);
        
        res.status(200).json({
            success: true,
            message: "Role updated successfully",
            data: updatedRole
        });
        operationalCache.invalidateOrgCaches(req.user?.org_id).catch(() => {});
    } catch (error) {
        console.error("Error updating user role:", error);
        res.status(500).json({
            success: false,
            error: "Failed to update user role"
        });
    }
};

// POST /api/employees - Create a single employee
const createEmployee = async (req, res) => {
    try {
        const created_by = req.user?.user_id;
        const { getEffectiveListContext } = require('../utils/acmAccess');
        const { orgId, branchId, deptId } = getEffectiveListContext(req);
        const org_id = orgId || req.user?.org_id;
        
        if (!org_id) {
            return res.status(400).json({
                success: false,
                error: "Organization ID is required"
            });
        }
        
        // ACM context is the source of truth (never re-read login home branch)
        const userBranchId = branchId || null;
        
        const employeeData = { ...req.body };
        // Prefer ACM dept when body omitted
        if (!employeeData.dept_id && deptId) {
            employeeData.dept_id = deptId;
        }
        
        // Validate required fields
        if (!employeeData.first_name || !employeeData.first_name.trim()) {
            return res.status(400).json({
                success: false,
                error: "First name is required"
            });
        }
        
        if (!employeeData.email_id || !employeeData.email_id.trim()) {
            return res.status(400).json({
                success: false,
                error: "Email is required"
            });
        }

        const emailId = String(employeeData.email_id).trim();
        if (!/^[^\s@]+@[^\s@]+\.com$/i.test(emailId)) {
            return res.status(400).json({
                success: false,
                error: "Email must be in the format name@domain.com",
                code: "EMAIL_MUST_BE_DOT_COM",
            });
        }
        employeeData.email_id = emailId;

        const existingByEmail = await model.findEmployeeByEmail(
            employeeData.email_id,
            org_id,
        );
        if (existingByEmail) {
            return res.status(409).json({
                success: false,
                error: `Email "${employeeData.email_id.trim()}" is already used by employee ${existingByEmail.employee_id}`,
                code: "EMAIL_ALREADY_EXISTS",
                existingEmployee: {
                    employee_id: existingByEmail.employee_id,
                    emp_int_id: existingByEmail.emp_int_id,
                    full_name: existingByEmail.full_name,
                },
            });
        }
        
        if (!employeeData.phone_number || !employeeData.phone_number.trim()) {
            return res.status(400).json({
                success: false,
                error: "Phone number is required"
            });
        }
        
        if (!employeeData.dept_id) {
            return res.status(400).json({
                success: false,
                error: "Department is required"
            });
        }

        if (!employeeData.employee_type || !String(employeeData.employee_type).trim()) {
            return res.status(400).json({
                success: false,
                error: "Employment type is required"
            });
        }

        if (!employeeData.joining_date || !String(employeeData.joining_date).trim()) {
            return res.status(400).json({
                success: false,
                error: "Joining date is required"
            });
        }
        
        // Create employee
        const newEmployee = await model.createEmployee(
            employeeData,
            created_by,
            org_id,
            userBranchId
        );

        operationalCache.invalidateOrgCaches(org_id).catch(() => {});

        res.status(201).json({
            success: true,
            message: "Employee created successfully",
            data: newEmployee
        });
    } catch (error) {
        console.error("Error creating employee:", error);
        if (error.code === "EMAIL_ALREADY_EXISTS" || error.statusCode === 409) {
            return res.status(409).json({
                success: false,
                error: error.message,
                code: "EMAIL_ALREADY_EXISTS",
            });
        }
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                error: "Email already exists for another employee in this organization",
                code: "EMAIL_ALREADY_EXISTS",
            });
        }
        res.status(500).json({
            success: false,
            error: "Failed to create employee",
            details: error.message
        });
    }
};

module.exports = {
    getAllEmployees,
    getEmployeeById,
    getEmployeesByDepartment,
    getAllEmployeesWithJobRoles,
    updateEmployeeStatus,
    updateEmployee,
    assignRoleToEmployee,
    getUserRoles,
    deleteUserRole,
    updateUserRole,
    createEmployee,
}; 