// src/api.js
// JSON API used by the leeDrive frontend. All routes require a signed-in user.
const express = require("express");
const Busboy = require("busboy");
const { v4: uuidv4 } = require("uuid");
const storage = require("./storage");

const router = express.Router();

const me = (req) => req.session.user;

// Who am I
router.get("/me", (req, res) => {
  const u = me(req);
  res.json({ name: u.name, email: u.email });
});

// List a folder
router.get("/files", async (req, res) => {
  try {
    const result = await storage.listFolder(me(req).oid, req.query.path || "");
    res.json(result);
  } catch (err) {
    console.error("list error:", err);
    res.status(500).json({ error: "Could not list files" });
  }
});

// Upload (streams straight to Blob Storage — handles big videos fine)
router.post("/files/upload", (req, res) => {
  const relPath = req.query.path || "";
  const bb = Busboy({ headers: req.headers });
  const uploads = [];

  bb.on("file", (field, fileStream, info) => {
    const { filename, mimeType } = info;
    uploads.push(
      storage.uploadStream(me(req).oid, relPath, filename, fileStream, mimeType)
    );
  });
  bb.on("close", async () => {
    try {
      await Promise.all(uploads);
      res.json({ ok: true, count: uploads.length });
    } catch (err) {
      console.error("upload error:", err);
      res.status(500).json({ error: "Upload failed" });
    }
  });
  bb.on("error", (err) => {
    console.error("busboy error:", err);
    res.status(500).json({ error: "Upload failed" });
  });
  req.pipe(bb);
});

// Download
router.get("/files/download", async (req, res) => {
  try {
    const relPath = req.query.path;
    if (!relPath) return res.status(400).json({ error: "path required" });
    const { stream, contentType, size } = await storage.downloadStream(
      me(req).oid,
      relPath
    );
    const fileName = relPath.split("/").pop();
    res.setHeader("Content-Type", contentType);
    if (size) res.setHeader("Content-Length", size);
    const disposition = req.query.inline === "1" ? "inline" : "attachment";
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    stream.pipe(res);
  } catch (err) {
    console.error("download error:", err);
    res.status(404).json({ error: "File not found" });
  }
});

// Delete file or folder
router.delete("/files", async (req, res) => {
  try {
    const { path: relPath, type } = req.query;
    if (!relPath) return res.status(400).json({ error: "path required" });
    if (type === "folder") await storage.deleteFolder(me(req).oid, relPath);
    else await storage.deleteFile(me(req).oid, relPath);
    res.json({ ok: true });
  } catch (err) {
    console.error("delete error:", err);
    res.status(500).json({ error: "Delete failed" });
  }
});

// Create folder
router.post("/folders", async (req, res) => {
  try {
    const { path: relPath = "", name } = req.body;
    if (!name) return res.status(400).json({ error: "name required" });
    await storage.createFolder(me(req).oid, relPath, name);
    res.json({ ok: true });
  } catch (err) {
    console.error("mkdir error:", err);
    res.status(500).json({ error: "Could not create folder" });
  }
});

// Rename file
router.post("/files/rename", async (req, res) => {
  try {
    const { path: relPath, newName } = req.body;
    if (!relPath || !newName)
      return res.status(400).json({ error: "path and newName required" });
    await storage.renameFile(me(req).oid, relPath, newName);
    res.json({ ok: true });
  } catch (err) {
    console.error("rename error:", err);
    res.status(500).json({ error: "Rename failed" });
  }
});

// Share: time-limited public link (SAS)
router.post("/share/link", async (req, res) => {
  try {
    const { path: relPath, hours } = req.body;
    if (!relPath) return res.status(400).json({ error: "path required" });
    const h = Math.min(Math.max(parseInt(hours, 10) || 72, 1), 168); // 1h–7d
    const url = await storage.getShareLink(me(req).oid, relPath, h);
    res.json({ url, hours: h });
  } catch (err) {
    console.error("share link error:", err);
    res.status(500).json({ error: "Could not create share link" });
  }
});

// Share with another signed-in user, by their Microsoft email
router.post("/share/user", async (req, res) => {
  try {
    const { path: relPath, email } = req.body;
    if (!relPath || !email)
      return res.status(400).json({ error: "path and email required" });
    const share = {
      id: uuidv4(),
      ownerOid: me(req).oid,
      ownerName: me(req).name,
      ownerEmail: me(req).email,
      toEmail: email.trim().toLowerCase(),
      path: storage.cleanPath(relPath),
      name: relPath.split("/").pop(),
      sharedAt: new Date().toISOString(),
    };
    await storage.addUserShare(share);
    res.json({ ok: true });
  } catch (err) {
    console.error("share user error:", err);
    res.status(500).json({ error: "Could not share with user" });
  }
});

// Shared with me
router.get("/shared", async (req, res) => {
  try {
    const shares = await storage.listUserShares(me(req).email);
    res.json({
      shares: shares.map(({ id, name, ownerName, ownerEmail, sharedAt }) => ({
        id,
        name,
        ownerName,
        ownerEmail,
        sharedAt,
      })),
    });
  } catch (err) {
    console.error("shared list error:", err);
    res.status(500).json({ error: "Could not list shared items" });
  }
});

// Download a file that was shared with me
router.get("/shared/:id/download", async (req, res) => {
  try {
    const share = await storage.getUserShare(me(req).email, req.params.id);
    if (!share) return res.status(404).json({ error: "Share not found" });
    const { stream, contentType, size } = await storage.downloadSharedStream(share);
    res.setHeader("Content-Type", contentType);
    if (size) res.setHeader("Content-Length", size);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(share.name)}`
    );
    stream.pipe(res);
  } catch (err) {
    console.error("shared download error:", err);
    res.status(404).json({ error: "File not found" });
  }
});

// Remove an item from my "Shared with me"
router.delete("/shared/:id", async (req, res) => {
  try {
    await storage.removeUserShare(me(req).email, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error("shared remove error:", err);
    res.status(500).json({ error: "Could not remove share" });
  }
});

module.exports = router;
