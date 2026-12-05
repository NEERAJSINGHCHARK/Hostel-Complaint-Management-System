const jwt = require("jsonwebtoken");
const User = require("../models/user");

const generateToken = (user) => {
  return jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: "7d",
  });
};

const sanitizeUser = (user) => ({
  _id: user._id,
  fullName: user.fullName,
  email: user.email,
  role: user.role,
  studentId: user.studentId || "",
  hostelBlock: user.hostelBlock || "",
  roomNumber: user.roomNumber || "",
  phone: user.phone || "",
  specialization: user.specialization || "",
  isActive: user.isActive,
  createdAt: user.createdAt,
});

/**
 * POST /api/auth/register
 * Registers a new student account and returns a JWT token.
 */
const register = async (req, res, next) => {
  try {
    const { fullName, email, password, studentId, hostelBlock, roomNumber, phone } = req.body;

    if (!fullName || !email || !password) {
      res.status(400);
      return next(new Error("Full name, email, and password are required"));
    }

    if (!studentId || !hostelBlock || !roomNumber) {
      res.status(400);
      return next(new Error("Student ID, hostel block, and room number are required"));
    }

    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      res.status(409);
      return next(new Error("An account with this email already exists"));
    }

    const user = await User.create({
      fullName: fullName.trim(),
      email: email.toLowerCase().trim(),
      password,
      role: "student",
      studentId: studentId.trim(),
      hostelBlock: hostelBlock.trim(),
      roomNumber: roomNumber.trim(),
      phone: phone ? phone.trim() : "",
    });

    const token = generateToken(user);
    res.status(201).json({
      success: true,
      message: "Registration successful",
      token,
      user: sanitizeUser(user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/login
 * Authenticates a user (student, admin, or staff) and returns a JWT token.
 */
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400);
      return next(new Error("Email and password are required"));
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() }).select("+password");
    if (!user) {
      res.status(401);
      return next(new Error("Invalid email or password"));
    }

    if (!user.isActive) {
      res.status(403);
      return next(new Error("Your account is deactivated. Please contact the administrator."));
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      res.status(401);
      return next(new Error("Invalid email or password"));
    }

    const token = generateToken(user);
    res.json({
      success: true,
      message: "Login successful",
      token,
      user: sanitizeUser(user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/auth/me
 * Returns the authenticated user's profile.
 */
const getMe = async (req, res) => {
  res.json({
    success: true,
    user: sanitizeUser(req.user),
  });
};

/**
 * PUT /api/auth/profile
 * Updates profile fields for the authenticated user.
 */
const updateProfile = async (req, res, next) => {
  try {
    const { fullName, phone, hostelBlock, roomNumber, currentPassword, newPassword } = req.body;
    const user = await User.findById(req.user._id).select("+password");

    if (!user) {
      res.status(404);
      return next(new Error("User not found"));
    }

    if (fullName !== undefined && fullName.trim()) user.fullName = fullName.trim();
    if (phone !== undefined) user.phone = phone.trim();
    if (hostelBlock !== undefined && user.role === "student") user.hostelBlock = hostelBlock.trim();
    if (roomNumber !== undefined && user.role === "student") user.roomNumber = roomNumber.trim();

    if (newPassword) {
      if (!currentPassword) {
        res.status(400);
        return next(new Error("Current password is required to set a new password"));
      }
      const match = await user.matchPassword(currentPassword);
      if (!match) {
        res.status(400);
        return next(new Error("Current password is incorrect"));
      }
      user.password = newPassword;
    }

    await user.save();
    res.json({
      success: true,
      message: "Profile updated successfully",
      user: sanitizeUser(user),
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { register, login, getMe, updateProfile };
