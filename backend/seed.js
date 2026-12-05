const dotenv = require("dotenv");
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const User = require("./models/user");

dotenv.config();

const defaultAccounts = [
  {
    fullName: "Hostel Warden (Admin)",
    email: "warden@hostel.edu",
    password: "Password@123",
    role: "admin",
    phone: "9876543210",
  },
  {
    fullName: "Rajesh Kumar",
    email: "electrical.staff@hostel.edu",
    password: "Password@123",
    role: "staff",
    phone: "9876543211",
    specialization: "Electrical",
  },
  {
    fullName: "Suresh Verma",
    email: "plumbing.staff@hostel.edu",
    password: "Password@123",
    role: "staff",
    phone: "9876543212",
    specialization: "Plumbing",
  },
  {
    fullName: "Meena Devi",
    email: "cleaning.staff@hostel.edu",
    password: "Password@123",
    role: "staff",
    phone: "9876543213",
    specialization: "Cleaning",
  },
  {
    fullName: "Arjun Singh",
    email: "furniture.staff@hostel.edu",
    password: "Password@123",
    role: "staff",
    phone: "9876543214",
    specialization: "Furniture",
  },
];

const seedUsers = async () => {
  try {
    await connectDB();

    for (const account of defaultAccounts) {
      const existing = await User.findOne({ email: account.email });
      if (!existing) {
        await User.create(account);
        console.log(`Created ${account.role}: ${account.email}`);
      } else {
        console.log(`Already exists (${account.role}): ${account.email}`);
      }
    }

    await mongoose.connection.close();
    console.log("Seed complete.");
  } catch (error) {
    console.error("Seed failed:", error.message);
    process.exit(1);
  }
};

seedUsers();
