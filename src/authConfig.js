// src/authConfig.js
// Microsoft Entra ID (MSAL Node) configuration for leeDrive.
require("dotenv").config();
const msal = require("@azure/msal-node");

const required = ["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_CLIENT_SECRET"];
for (const key of required) {
  if (!process.env[key]) {
    console.warn(`[leeDrive] Missing environment variable: ${key}`);
  }
}

const msalConfig = {
  auth: {
    clientId: process.env.ENTRA_CLIENT_ID,
    authority: `https://login.microsoftonline.com/${process.env.ENTRA_TENANT_ID}`,
    clientSecret: process.env.ENTRA_CLIENT_SECRET,
  },
  system: {
    loggerOptions: {
      loggerCallback(level, message) {
        if (level <= msal.LogLevel.Warning) console.log(message);
      },
      piiLoggingEnabled: false,
      logLevel: msal.LogLevel.Warning,
    },
  },
};

const confidentialClient = new msal.ConfidentialClientApplication(msalConfig);

module.exports = {
  confidentialClient,
  REDIRECT_URI: process.env.REDIRECT_URI || "http://localhost:3000/auth/callback",
  POST_LOGOUT_REDIRECT_URI:
    process.env.POST_LOGOUT_REDIRECT_URI || "http://localhost:3000/",
  SCOPES: ["openid", "profile", "email"],
  TENANT_ID: process.env.ENTRA_TENANT_ID,
};
