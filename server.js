// server.js — leeDrive
require("dotenv").config();
const path = require("path");
const express = require("express");
const session = require("express-session");
const { router: authRouter, ensureAuth } = require("./src/auth");
const apiRouter = require("./src/api");
const storage = require("./src/storage");

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === "production" || !!process.env.WEBSITE_SITE_NAME;

// Azure App Service sits behind a proxy — needed for secure cookies.
app.set("trust proxy", 1);

app.use(express.json());
app.use(
  session({
    name: "leedrive.sid",
    secret: process.env.SESSION_SECRET || "dev-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: IS_PROD,
      maxAge: 8 * 60 * 60 * 1000, // 8 hours
    },
  })
);

// Auth routes
app.use("/auth", authRouter);

// Login page (public)
app.get("/login", (req, res) => {
  if (req.session.user) return res.redirect("/");
  res.sendFile(path.join(__dirname, "public", "login.html"));
});

// Static assets (CSS/JS are public; the app page itself is guarded below)
app.use(
  "/assets",
  express.static(path.join(__dirname, "public"), { index: false })
);

// Everything below requires sign-in
app.use(ensureAuth);
app.use("/api", apiRouter);

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, async () => {
  console.log(`leeDrive running on http://localhost:${PORT}`);
  try {
    await storage.init();
  } catch (err) {
    console.error("[leeDrive] Storage init failed:", err.message);
  }
});
