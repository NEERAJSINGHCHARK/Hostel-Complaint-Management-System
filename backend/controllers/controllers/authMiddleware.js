const jwt = require("jsonwebtoken");
const User = require("../models/user");

/**
 * Verifies the Bearer JWT token and attaches the active user document to req.user.
 */
const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401);
      return next(new Error("Not authorized, missing or invalid token"));
    }

    const token = authHeader.split(" ")[1];
    if (!token) {
      res.status(401);
      return next(new Error("Not authorized, token missing"));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select("-password");

    if (!user) {
      res.status(401);
      return next(new Error("User no longer exists"));
    }

    if (!user.isActive) {
      res.status(403);
      return next(new Error("Your account has been deactivated. Please contact the warden."));
    }

    req.user = user;
    next();
  } catch (error) {
    res.status(401);
    next(new Error("Not authorized, token invalid or expired"));
  }
};

/**
 * Restricts route access to users whose role is in the allowed list.
 */
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403);
      return next(new Error(`Access denied for role '${req.user ? req.user.role : "unknown"}'`));
    }
    next();
  };
};

module.exports = { protect, authorize };
