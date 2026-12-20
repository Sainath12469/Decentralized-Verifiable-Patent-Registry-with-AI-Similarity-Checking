/* Generates one .txt file per sample patent from patents.json.
 * Each .txt (title, abstract, description, claims) is the document that gets hashed/uploaded. */
const fs = require("fs");
const path = require("path");

const patents = JSON.parse(fs.readFileSync(path.join(__dirname, "patents.json"), "utf8"));
for (const p of patents) {
  const text =
    `TITLE\n${p.title}\n\nABSTRACT\n${p.abstract}\n\nDESCRIPTION\n${p.description}\n\nCLAIMS\n${p.claims}\n`;
  fs.writeFileSync(path.join(__dirname, `${p.key}.txt`), text, "utf8");
}
console.log(`Wrote ${patents.length} sample documents.`);
