const crypto = require("crypto");
const fs = require("fs");

/** "0x" + SHA-256 (hex) of the given bytes. */
function sha256Bytes(buffer) {
  return "0x" + crypto.createHash("sha256").update(buffer).digest("hex");
}

/** Streams a file from disk and returns "0x" + SHA-256 of its bytes. */
function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(filePath)
      .on("error", reject)
      .on("data", (d) => h.update(d))
      .on("end", () => resolve("0x" + h.digest("hex")));
  });
}

module.exports = { sha256Bytes, sha256File };
