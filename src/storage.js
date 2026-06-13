// src/storage.js
// Azure Blob Storage layer for leeDrive.
//
// Layout inside one container (default "leedrive"):
//   users/<oid>/<path...>           a user's files; folders are blob prefixes
//   users/<oid>/<path...>/.keep    placeholder so empty folders exist
//   shares/<email>/<shareId>.json  "shared with me" records, keyed by recipient email
//
// Auth: connection string (account key) OR managed identity / DefaultAzureCredential.
require("dotenv").config();
const {
  BlobServiceClient,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
  BlobSASPermissions,
} = require("@azure/storage-blob");
const { DefaultAzureCredential } = require("@azure/identity");

const CONTAINER = process.env.AZURE_STORAGE_CONTAINER || "leedrive";
const CONN = process.env.AZURE_STORAGE_CONNECTION_STRING;
const ACCOUNT = process.env.AZURE_STORAGE_ACCOUNT_NAME;

let blobService;
let sharedKeyCredential = null; // present only with connection-string auth

if (CONN) {
  blobService = BlobServiceClient.fromConnectionString(CONN);
  const name = /AccountName=([^;]+)/.exec(CONN)?.[1];
  const key = /AccountKey=([^;]+)/.exec(CONN)?.[1];
  if (name && key) sharedKeyCredential = new StorageSharedKeyCredential(name, key);
} else if (ACCOUNT) {
  blobService = new BlobServiceClient(
    `https://${ACCOUNT}.blob.core.windows.net`,
    new DefaultAzureCredential()
  );
} else {
  console.warn(
    "[leeDrive] No storage configured. Set AZURE_STORAGE_CONNECTION_STRING or AZURE_STORAGE_ACCOUNT_NAME."
  );
}

function container() {
  return blobService.getContainerClient(CONTAINER);
}

async function init() {
  if (!blobService) return;
  await container().createIfNotExists(); // private container — no public access
  console.log(`[leeDrive] Container "${CONTAINER}" ready.`);
}

// ── Path helpers ────────────────────────────────────────────
// "path" from the client is relative to the user's root, e.g. "Photos/2026".
function cleanPath(p) {
  return (p || "")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== "." && s !== "..")
    .join("/");
}

function userPrefix(oid) {
  return `users/${oid}/`;
}

function blobNameFor(oid, relPath) {
  return userPrefix(oid) + cleanPath(relPath);
}

// ── Listing ─────────────────────────────────────────────────
async function listFolder(oid, relPath) {
  const base = blobNameFor(oid, relPath);
  const prefix = base.endsWith("/") || cleanPath(relPath) === "" ? userPrefix(oid) + (cleanPath(relPath) ? cleanPath(relPath) + "/" : "") : base + "/";

  const folders = [];
  const files = [];
  for await (const item of container().listBlobsByHierarchy("/", { prefix })) {
    if (item.kind === "prefix") {
      const name = item.name.slice(prefix.length).replace(/\/$/, "");
      folders.push({ type: "folder", name });
    } else {
      const name = item.name.slice(prefix.length);
      if (name === ".keep") continue; // hide folder placeholders
      files.push({
        type: "file",
        name,
        size: item.properties.contentLength || 0,
        contentType: item.properties.contentType || "application/octet-stream",
        modified: item.properties.lastModified,
      });
    }
  }
  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { folders, files };
}

// ── Upload / download / delete ──────────────────────────────
async function uploadStream(oid, relPath, fileName, stream, contentType) {
  const dir = cleanPath(relPath);
  const blobName = userPrefix(oid) + (dir ? dir + "/" : "") + cleanPath(fileName);
  const blockBlob = container().getBlockBlobClient(blobName);
  await blockBlob.uploadStream(stream, 4 * 1024 * 1024, 8, {
    blobHTTPHeaders: { blobContentType: contentType || "application/octet-stream" },
  });
  return blobName;
}

async function downloadStream(oid, relPath) {
  const blob = container().getBlobClient(blobNameFor(oid, relPath));
  const props = await blob.getProperties();
  const resp = await blob.download();
  return {
    stream: resp.readableStreamBody,
    contentType: props.contentType || "application/octet-stream",
    size: props.contentLength,
  };
}

async function deleteFile(oid, relPath) {
  await container().deleteBlob(blobNameFor(oid, relPath));
}

async function deleteFolder(oid, relPath) {
  const prefix = blobNameFor(oid, relPath) + "/";
  for await (const item of container().listBlobsFlat({ prefix })) {
    await container().deleteBlob(item.name);
  }
}

// ── Folders / rename ────────────────────────────────────────
async function createFolder(oid, relPath, name) {
  const dir = cleanPath(relPath);
  const blobName =
    userPrefix(oid) + (dir ? dir + "/" : "") + cleanPath(name) + "/.keep";
  await container()
    .getBlockBlobClient(blobName)
    .upload("", 0, { blobHTTPHeaders: { blobContentType: "application/octet-stream" } });
}

async function renameFile(oid, relPath, newName) {
  const src = blobNameFor(oid, relPath);
  const parts = cleanPath(relPath).split("/");
  parts[parts.length - 1] = cleanPath(newName);
  const dst = userPrefix(oid) + parts.join("/");
  if (src === dst) return;

  const srcClient = container().getBlobClient(src);
  const dstClient = container().getBlobClient(dst);
  const poller = await dstClient.beginCopyFromURL(srcClient.url);
  await poller.pollUntilDone();
  await srcClient.delete();
}

// ── Share links (SAS) ───────────────────────────────────────
async function getShareLink(oid, relPath, hours = 72) {
  const blobName = blobNameFor(oid, relPath);
  const blobClient = container().getBlobClient(blobName);
  const startsOn = new Date(Date.now() - 5 * 60 * 1000);
  const expiresOn = new Date(Date.now() + hours * 60 * 60 * 1000);
  const permissions = BlobSASPermissions.parse("r");

  let sas;
  if (sharedKeyCredential) {
    sas = generateBlobSASQueryParameters(
      { containerName: CONTAINER, blobName, permissions, startsOn, expiresOn },
      sharedKeyCredential
    ).toString();
  } else {
    // Managed identity → user delegation SAS (max 7 days)
    const udk = await blobService.getUserDelegationKey(startsOn, expiresOn);
    sas = generateBlobSASQueryParameters(
      { containerName: CONTAINER, blobName, permissions, startsOn, expiresOn },
      udk,
      blobService.accountName
    ).toString();
  }
  return `${blobClient.url}?${sas}`;
}

// ── Share with a user (by email) ────────────────────────────
async function addUserShare(share) {
  const blobName = `shares/${share.toEmail}/${share.id}.json`;
  const data = JSON.stringify(share);
  await container()
    .getBlockBlobClient(blobName)
    .upload(data, Buffer.byteLength(data), {
      blobHTTPHeaders: { blobContentType: "application/json" },
    });
}

async function listUserShares(email) {
  const prefix = `shares/${email}/`;
  const shares = [];
  for await (const item of container().listBlobsFlat({ prefix })) {
    const buf = await container().getBlobClient(item.name).downloadToBuffer();
    try {
      shares.push(JSON.parse(buf.toString("utf8")));
    } catch {
      /* skip corrupt record */
    }
  }
  shares.sort((a, b) => (b.sharedAt || "").localeCompare(a.sharedAt || ""));
  return shares;
}

async function getUserShare(email, shareId) {
  const blob = container().getBlobClient(`shares/${email}/${shareId}.json`);
  if (!(await blob.exists())) return null;
  const buf = await blob.downloadToBuffer();
  return JSON.parse(buf.toString("utf8"));
}

async function removeUserShare(email, shareId) {
  await container().deleteBlob(`shares/${email}/${shareId}.json`);
}

async function downloadSharedStream(share) {
  // Stream the owner's blob on behalf of the recipient.
  return downloadStream(share.ownerOid, share.path);
}

module.exports = {
  init,
  cleanPath,
  listFolder,
  uploadStream,
  downloadStream,
  deleteFile,
  deleteFolder,
  createFolder,
  renameFile,
  getShareLink,
  addUserShare,
  listUserShares,
  getUserShare,
  removeUserShare,
  downloadSharedStream,
};
