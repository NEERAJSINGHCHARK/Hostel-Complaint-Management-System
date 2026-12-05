const Complaint = require("../models/complaint");
const User = require("../models/user");
const Feedback = require("../models/Feedback");
const StatusHistory = require("../models/StatusHistory");
const { CATEGORIES, PRIORITIES, STATUSES, STATUS_TRANSITIONS } = require("../utils/constants");

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Builds the base Mongo filter scoped to the authenticated user's role.
 */
const buildRoleScope = (user) => {
  if (user.role === "student") return { student: user._id };
  if (user.role === "staff") return { assignedTo: user._id };
  return {};
};

const canAccessComplaint = (user, complaint) => {
  if (user.role === "admin") return true;
  if (user.role === "student") {
    const studentId = complaint.student._id || complaint.student;
    return String(studentId) === String(user._id);
  }
  if (user.role === "staff") {
    if (!complaint.assignedTo) return false;
    const assignedId = complaint.assignedTo._id || complaint.assignedTo;
    return String(assignedId) === String(user._id);
  }
  return false;
};

/**
 * POST /api/complaints
 * Student-only: submits a new hostel complaint and records initial status history.
 */
const createComplaint = async (req, res, next) => {
  try {
    const { title, description, category, priority, hostelBlock, roomNumber } = req.body;

    if (!title || !description || !category) {
      res.status(400);
      return next(new Error("Title, description, and category are required"));
    }

    const resolvedBlock = (hostelBlock || req.user.hostelBlock || "").trim();
    const resolvedRoom = (roomNumber || req.user.roomNumber || "").trim();

    if (!resolvedBlock || !resolvedRoom) {
      res.status(400);
      return next(new Error("Hostel block and room number are required"));
    }

    const imagePath = req.file ? `/uploads/${req.file.filename}` : "";

    const complaint = await Complaint.create({
      student: req.user._id,
      title: title.trim(),
      description: description.trim(),
      category,
      priority: PRIORITIES.includes(priority) ? priority : "Medium",
      hostelBlock: resolvedBlock,
      roomNumber: resolvedRoom,
      image: imagePath,
      status: "Pending",
    });

    await StatusHistory.create({
      complaint: complaint._id,
      oldStatus: null,
      newStatus: "Pending",
      changedBy: req.user._id,
      remarks: "Complaint submitted by student",
    });

    const populated = await Complaint.findById(complaint._id)
      .populate("student", "fullName email studentId hostelBlock roomNumber phone")
      .populate("assignedTo", "fullName email phone specialization");

    res.status(201).json({
      success: true,
      message: "Complaint submitted successfully",
      complaint: populated,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/complaints
 * Lists complaints scoped by role, with optional filters and feedback status attached.
 */
const getComplaints = async (req, res, next) => {
  try {
    const { status, category, priority, hostelBlock, assignedTo, search } = req.query;
    const filter = buildRoleScope(req.user);

    if (status && STATUSES.includes(status)) filter.status = status;
    if (category && CATEGORIES.includes(category)) filter.category = category;
    if (priority && PRIORITIES.includes(priority)) filter.priority = priority;
    if (hostelBlock && hostelBlock.trim()) {
      filter.hostelBlock = new RegExp(`^${escapeRegex(hostelBlock.trim())}$`, "i");
    }
    if (assignedTo && req.user.role === "admin") {
      if (assignedTo === "unassigned") {
        filter.assignedTo = null;
      } else {
        filter.assignedTo = assignedTo;
      }
    }
    if (search && search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [
        { title: regex },
        { description: regex },
        { hostelBlock: regex },
        { roomNumber: regex },
        { category: regex },
      ];
    }

    const complaints = await Complaint.find(filter)
      .populate("student", "fullName email studentId hostelBlock roomNumber phone")
      .populate("assignedTo", "fullName email phone specialization")
      .sort({ createdAt: -1 })
      .lean();

    const complaintIds = complaints.map((c) => c._id);
    const feedbacks = await Feedback.find({ complaint: { $in: complaintIds } }).lean();
    const feedbackMap = new Map(feedbacks.map((fb) => [String(fb.complaint), fb]));

    const enriched = complaints.map((c) => ({
      ...c,
      feedback: feedbackMap.get(String(c._id)) || null,
    }));

    res.json({
      success: true,
      count: enriched.length,
      complaints: enriched,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/complaints/stats
 * Returns role-scoped counts by status, category, priority, and average feedback rating.
 */
const getComplaintStats = async (req, res, next) => {
  try {
    const scope = buildRoleScope(req.user);

    const [statusAgg, categoryAgg, priorityAgg, totalCount, feedbackAgg] = await Promise.all([
      Complaint.aggregate([
        { $match: scope },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      Complaint.aggregate([
        { $match: scope },
        { $group: { _id: "$category", count: { $sum: 1 } } },
      ]),
      Complaint.aggregate([
        { $match: scope },
        { $group: { _id: "$priority", count: { $sum: 1 } } },
      ]),
      Complaint.countDocuments(scope),
      req.user.role === "admin"
        ? Feedback.aggregate([
            { $group: { _id: null, avgRating: { $avg: "$rating" }, totalFeedback: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
    ]);

    const byStatus = {};
    STATUSES.forEach((s) => {
      byStatus[s] = 0;
    });
    statusAgg.forEach((item) => {
      byStatus[item._id] = item.count;
    });

    const byCategory = {};
    CATEGORIES.forEach((c) => {
      byCategory[c] = 0;
    });
    categoryAgg.forEach((item) => {
      byCategory[item._id] = item.count;
    });

    const byPriority = {};
    PRIORITIES.forEach((p) => {
      byPriority[p] = 0;
    });
    priorityAgg.forEach((item) => {
      byPriority[item._id] = item.count;
    });

    const ratingSummary = feedbackAgg[0] || { avgRating: 0, totalFeedback: 0 };

    res.json({
      success: true,
      stats: {
        total: totalCount,
        byStatus,
        byCategory,
        byPriority,
        averageRating: ratingSummary.avgRating ? Number(ratingSummary.avgRating.toFixed(2)) : 0,
        totalFeedback: ratingSummary.totalFeedback || 0,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/complaints/:id
 * Returns complaint details along with chronological status history and feedback.
 */
const getComplaintById = async (req, res, next) => {
  try {
    const complaint = await Complaint.findById(req.params.id)
      .populate("student", "fullName email studentId hostelBlock roomNumber phone")
      .populate("assignedTo", "fullName email phone specialization");

    if (!complaint) {
      res.status(404);
      return next(new Error("Complaint not found"));
    }

    if (!canAccessComplaint(req.user, complaint)) {
      res.status(403);
      return next(new Error("You do not have permission to view this complaint"));
    }

    const [history, feedback] = await Promise.all([
      StatusHistory.find({ complaint: complaint._id })
        .populate("changedBy", "fullName role email")
        .sort({ createdAt: 1 }),
      Feedback.findOne({ complaint: complaint._id }).populate("student", "fullName email"),
    ]);

    res.json({
      success: true,
      complaint,
      history,
      feedback,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/complaints/:id/assign
 * Admin-only: assigns a complaint to an active maintenance staff member.
 */
const assignComplaint = async (req, res, next) => {
  try {
    const { staffId, remarks } = req.body;
    if (!staffId) {
      res.status(400);
      return next(new Error("Staff member ID is required"));
    }

    const [complaint, staffMember] = await Promise.all([
      Complaint.findById(req.params.id),
      User.findById(staffId),
    ]);

    if (!complaint) {
      res.status(404);
      return next(new Error("Complaint not found"));
    }

    if (!staffMember || staffMember.role !== "staff") {
      res.status(400);
      return next(new Error("Selected user is not a maintenance staff member"));
    }

    if (!staffMember.isActive) {
      res.status(400);
      return next(new Error("Selected staff member account is inactive"));
    }

    const oldStatus = complaint.status;
    if (oldStatus !== "Pending" && oldStatus !== "Assigned") {
      res.status(400);
      return next(new Error(`Cannot assign a complaint in '${oldStatus}' status`));
    }

    complaint.assignedTo = staffMember._id;
    complaint.status = "Assigned";
    await complaint.save();

    await StatusHistory.create({
      complaint: complaint._id,
      oldStatus,
      newStatus: "Assigned",
      changedBy: req.user._id,
      remarks:
        remarks && remarks.trim()
          ? remarks.trim()
          : `Assigned to ${staffMember.fullName} (${staffMember.specialization || "Staff"})`,
    });

    const populated = await Complaint.findById(complaint._id)
      .populate("student", "fullName email studentId hostelBlock roomNumber phone")
      .populate("assignedTo", "fullName email phone specialization");

    res.json({
      success: true,
      message: `Complaint assigned to ${staffMember.fullName}`,
      complaint: populated,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/complaints/:id/status
 * Updates complaint status following STATUS_TRANSITIONS and role permissions.
 */
const updateComplaintStatus = async (req, res, next) => {
  try {
    const { status: newStatus, remarks, resolutionRemarks } = req.body;

    if (!newStatus || !STATUSES.includes(newStatus)) {
      res.status(400);
      return next(new Error("Valid target status is required"));
    }

    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) {
      res.status(404);
      return next(new Error("Complaint not found"));
    }

    if (!canAccessComplaint(req.user, complaint)) {
      res.status(403);
      return next(new Error("You do not have permission to update this complaint"));
    }

    const oldStatus = complaint.status;
    const allowedNext = STATUS_TRANSITIONS[oldStatus] || [];
    if (!allowedNext.includes(newStatus)) {
      res.status(400);
      return next(
        new Error(
          `Invalid status transition from '${oldStatus}' to '${newStatus}'. Allowed: ${
            allowedNext.length ? allowedNext.join(", ") : "none"
          }`
        )
      );
    }

    if (req.user.role === "student" && newStatus !== "Cancelled") {
      res.status(403);
      return next(new Error("Students can only cancel pending complaints"));
    }

    if (req.user.role === "staff" && !["In Progress", "Resolved"].includes(newStatus)) {
      res.status(403);
      return next(new Error("Maintenance staff can only update complaints to In Progress or Resolved"));
    }

    complaint.status = newStatus;
    const finalRemarks = (resolutionRemarks || remarks || "").trim();
    if (newStatus === "Resolved" && finalRemarks) {
      complaint.resolutionRemarks = finalRemarks;
    } else if (newStatus === "Rejected" && finalRemarks) {
      complaint.resolutionRemarks = finalRemarks;
    }

    await complaint.save();

    await StatusHistory.create({
      complaint: complaint._id,
      oldStatus,
      newStatus,
      changedBy: req.user._id,
      remarks: finalRemarks || `Status updated from ${oldStatus} to ${newStatus}`,
    });

    const populated = await Complaint.findById(complaint._id)
      .populate("student", "fullName email studentId hostelBlock roomNumber phone")
      .populate("assignedTo", "fullName email phone specialization");

    res.json({
      success: true,
      message: `Complaint status updated to ${newStatus}`,
      complaint: populated,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/complaints/:id/feedback
 * Student-only: submits rating and comment for a Resolved or Closed complaint.
 */
const submitFeedback = async (req, res, next) => {
  try {
    const { rating, comment } = req.body;
    const numericRating = Number(rating);

    if (!numericRating || numericRating < 1 || numericRating > 5) {
      res.status(400);
      return next(new Error("Rating must be a number between 1 and 5"));
    }

    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) {
      res.status(404);
      return next(new Error("Complaint not found"));
    }

    if (String(complaint.student) !== String(req.user._id)) {
      res.status(403);
      return next(new Error("You can only submit feedback for your own complaints"));
    }

    if (!["Resolved", "Closed"].includes(complaint.status)) {
      res.status(400);
      return next(new Error("Feedback can only be submitted after the complaint is Resolved or Closed"));
    }

    const feedback = await Feedback.create({
      complaint: complaint._id,
      student: req.user._id,
      rating: numericRating,
      comment: comment ? comment.trim() : "",
    });

    res.status(201).json({
      success: true,
      message: "Thank you for your feedback!",
      feedback,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  createComplaint,
  getComplaints,
  getComplaintStats,
  getComplaintById,
  assignComplaint,
  updateComplaintStatus,
  submitFeedback,
};
