// src/auth.js
// Sign-in / sign-out routes and the auth guard middleware.
const express = require("express");
const crypto = require("crypto");
const {
  confidentialClient,
  REDIRECT_URI,
  POST_LOGOUT_REDIRECT_URI,
  SCOPES,
  TENANT_ID,
} = require("./authConfig");

const router = express.Router();

// Start the Microsoft sign-in flow (Authorization Code).
router.get("/signin", async (req, res) => {
  try {
    const state = crypto.randomBytes(16).toString("hex");
    req.session.authState = state;

    const authUrl = await confidentialClient.getAuthCodeUrl({
      scopes: SCOPES,
      redirectUri: REDIRECT_URI,
      state,
      prompt: "select_account",
    });
    res.redirect(authUrl);
  } catch (err) {
    console.error("signin error:", err);
    res.status(500).send("Could not start sign-in. Check server logs.");
  }
});

// Entra ID redirects back here with an authorization code.
router.get("/callback", async (req, res) => {
  try {
    if (req.query.error) {
      console.error("Entra returned error:", req.query.error_description);
      return res.redirect("/login?error=" + encodeURIComponent(req.query.error));
    }
    if (!req.query.code || req.query.state !== req.session.authState) {
      return res.redirect("/login?error=invalid_state");
    }
    delete req.session.authState;

    const result = await confidentialClient.acquireTokenByCode({
      code: req.query.code,
      scopes: SCOPES,
      redirectUri: REDIRECT_URI,
    });

    const claims = result.idTokenClaims || {};
    req.session.user = {
      oid: claims.oid || claims.sub,
      name: claims.name || "User",
      email: (claims.preferred_username || claims.email || "").toLowerCase(),
      tenant: claims.tid,
    };
    res.redirect("/");
  } catch (err) {
    console.error("callback error:", err);
    res.redirect("/login?error=token_exchange_failed");
  }
});

// Sign out locally and at Microsoft.
router.get("/signout", (req, res) => {
  req.session.destroy(() => {
    const logoutUrl =
      `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/logout` +
      `?post_logout_redirect_uri=${encodeURIComponent(POST_LOGOUT_REDIRECT_URI)}`;
    res.redirect(logoutUrl);
  });
});

// Guard for the app + API. APIs get 401 JSON; pages get the login screen.
function ensureAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (req.path.startsWith("/api/")) {
    return res.status(401).json({ error: "Not signed in" });
  }
  return res.redirect("/login");
}

module.exports = { router, ensureAuth };
