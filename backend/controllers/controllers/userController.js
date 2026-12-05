const User = require("../models/user");
const Complaint = require("../models/complaint");
const { ROLES, CATEGORIES } = require("../utils/constants");

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * GET /api/users
 * Admin-only: lists users filtered optionally by role, specialization, or search.
 */
const getUsers = async (req, res, next) => {
  try {
    const { role, specialization, search } = req.query;
    const filter = {};

    if (role && ROLES.includes(role)) {
      filter.role = role;
    }
    if (specialization && CATEGORIES.includes(specialization)) {
      filter.specialization = specialization;
    }
    if (search && search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [{ fullName: regex }, { email: regex }, { studentId: regex }];
    }

    const users = await User.find(filter).select("-password").sort({ createdAt: -1 });
    res.json({ success: true, count: users.length, users });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/users/staff
 * Admin-only: returns maintenance staff along with active complaint counts.
 */
const getStaffList = async (req, res, next) => {
  try {
    const staffMembers = await User.find({ role: "staff" })
      .select("-password")
      .sort({ fullName: 1 })
      .lean();

    const activeCounts = await Complaint.aggregate([
      {
        $match: {
          assignedTo: { $ne: null },
          status: { $in: ["Assigned", "In Progress"] },
        },
      },
      { $group: { _id: "$assignedTo", activeCount: { $sum: 1 } } },
    ]);

    const countMap = new Map(activeCounts.map((item) => [String(item._id), item.activeCount]));

    const staff = staffMembers.map((member) => ({
      ...member,
      activeCount: countMap.get(String(member._id)) || 0,
    }));

    res.json({ success: true, count: staff.length, staff });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users
 * Admin-only: creates a staff, admin, or student user account.
 */
const createUser = async (req, res, next) => {
  try {
    const { fullName, email, password, role, phone, specialization, studentId, hostelBlock, roomNumber } =
      req.body;

    if (!fullName || !email || !password || !role) {
      res.status(400);
      return next(new Error("Full name, email, password, and role are required"));
    }

    if (!ROLES.includes(role)) {
      res.status(400);
      return next(new Error(`Invalid role. Allowed: ${ROLES.join(", ")}`));
    }

    if (role === "staff" && !specialization) {
      res.status(400);
      return next(new Error("Specialization is required for maintenance staff"));
    }

    const userData = {
      fullName: fullName.trim(),
      email: email.toLowerCase().trim(),
      password,
      role,
      phone: phone ? phone.trim() : "",
    };

    if (role === "staff" && specialization) {
      userData.specialization = specialization;
    }
    if (role === "student") {
      if (studentId && studentId.trim()) userData.studentId = studentId.trim();
      if (hostelBlock && hostelBlock.trim()) userData.hostelBlock = hostelBlock.trim();
      if (roomNumber && roomNumber.trim()) userData.roomNumber = roomNumber.trim();
    }

    const created = await User.create(userData);
    const user = await User.findById(created._id).select("-password");

    res.status(201).json({
      success: true,
      message: `${role.charAt(0).toUpperCase() + role.slice(1)} account created successfully`,
      user,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/users/:id/toggle-active
 * Admin-only: enables or disables a user account.
 */
const toggleUserActive = async (req, res, next) => {
  try {
    if (String(req.params.id) === String(req.user._id)) {
      res.status(400);
      return next(new Error("You cannot deactivate your own account"));
    }

    const user = await User.findById(req.params.id).select("-password");
    if (!user) {
      res.status(404);
      return next(new Error("User not found"));
    }

    user.isActive = !user.isActive;
    await user.save();

    res.json({
      success: true,
      message: `User ${user.isActive ? "activated" : "deactivated"} successfully`,
      user,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { getUsers, getStaffList, createUser, toggleUserActive };
