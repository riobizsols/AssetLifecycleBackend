const isRealEstateUser = (user) =>
  [user?.tenant_org_id, user?.org_id].some(
    (id) => String(id || "").trim().toUpperCase() === "ORG007",
  );

const isPropertyViewerOnly = (user) => {
  if (!isRealEstateUser(user) || user?.hasSuperAccess) return false;
  const roles = Array.isArray(user?.roles) ? user.roles : [];
  if (!roles.length) return false;
  const isAdmin = roles.some((role) => {
    const id = String(role.job_role_id || "").trim().toUpperCase();
    const name = String(role.job_role_name || role.text || "").toLowerCase();
    return id === "JR001" || name.includes("admin");
  });
  if (isAdmin) return false;
  return roles.every((role) =>
    String(role.job_role_name || role.text || "").toLowerCase().includes("viewer"),
  );
};

const blockPropertyViewerWrites = (req, res, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  if (!isPropertyViewerOnly(req.user)) return next();
  return res.status(403).json({
    success: false,
    message: "Viewers can only see properties. Add, edit, and delete are not allowed.",
  });
};

module.exports = {
  isPropertyViewerOnly,
  isRealEstateUser,
  blockPropertyViewerWrites,
};
