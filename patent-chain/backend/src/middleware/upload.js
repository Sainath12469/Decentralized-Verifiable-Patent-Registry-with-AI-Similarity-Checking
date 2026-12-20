const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { E } = require("../errors");

const ALLOWED_EXT = [".pdf", ".txt"];
const ALLOWED_MIME = ["application/pdf", "text/plain", "application/octet-stream"];

function fileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (!ALLOWED_EXT.includes(ext) || !ALLOWED_MIME.includes(file.mimetype)) {
    return cb(E.badRequest("Only PDF or TXT documents are accepted"));
  }
  cb(null, true);
}

/** Disk upload for patent documents (PDF/TXT, <= 10 MB). Field name: "document". */
function documentUpload(config) {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, config.uploadDir),
    filename: (req, file, cb) =>
      cb(null, crypto.randomBytes(16).toString("hex") + path.extname(file.originalname || "").toLowerCase()),
  });
  return multer({ storage, fileFilter, limits: { fileSize: config.maxUploadBytes, files: 1 } }).single("document");
}

/** In-memory upload used by the public verify-document endpoint (nothing is stored). Field: "file". */
function memoryUpload(config) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 1 },
  }).single("file");
}

function removeFile(file) {
  if (file && file.path) {
    try {
      fs.rmSync(file.path, { force: true });
    } catch (e) {
      /* ignore */
    }
  }
}

module.exports = { documentUpload, memoryUpload, removeFile };
