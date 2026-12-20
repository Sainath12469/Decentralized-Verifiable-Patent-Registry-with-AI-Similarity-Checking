/* DEMO-ONLY helpers: reset, sample data. Only mounted when DEMO_MODE=true. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Application = require("../models/Application");
const { dropAll } = require("../db");
const { sha256File } = require("./hash");
const { ownerAddressFor, createApplicationRecord } = require("./applications");

const SEED_USERS = [
  { name: "Alice Rao", email: "alice@example.com", role: "INDIVIDUAL", password: "Demo#12345" },
  { name: "Bob Khan", email: "bob@example.com", role: "INDIVIDUAL", password: "Demo#12345" },
  {
    name: "Acme Research",
    email: "acme@example.com",
    role: "ORGANISATION",
    organisationName: "Acme Research Pvt Ltd",
    password: "Demo#12345",
  },
  { name: "Patent Approval Office", email: "pao@patentoffice.test", role: "PAO", password: "PaoPass#123" },
];

/** Creates the seed users that do not exist yet. PAO accounts exist only through this seed. */
async function seedUsers(config) {
  const out = [];
  for (const u of SEED_USERS) {
    let user = await User.findOne({ email: u.email });
    if (!user) {
      user = await User.create({
        name: u.name,
        email: u.email,
        role: u.role,
        organisationName: u.organisationName || "",
        passwordHash: await bcrypt.hash(u.password, 10),
        walletAddress: u.role === "PAO" ? config.paoAddress : "",
      });
    }
    out.push(user);
  }
  return out;
}

function clearUploads(uploadDir) {
  fs.mkdirSync(uploadDir, { recursive: true });
  for (const f of fs.readdirSync(uploadDir)) {
    try {
      fs.rmSync(path.join(uploadDir, f), { force: true, recursive: true });
    } catch (e) {
      /* ignore files in use */
    }
  }
}

/** Loads the section-7 sample patents as SUBMITTED applications with their fixed filing dates. */
async function loadSample(config) {
  const patents = JSON.parse(fs.readFileSync(path.join(config.demoDir, "patents.json"), "utf8"));
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const applications = {};
  const created = [];
  for (const p of patents) {
    const existing = await Application.findOne({ sampleKey: p.key });
    if (existing) {
      applications[p.key] = existing.applicationId;
      continue;
    }
    const user = await User.findOne({ email: p.applicantEmail });
    if (!user) throw new Error(`Sample applicant ${p.applicantEmail} is not seeded`);
    const source = path.join(config.demoDir, `${p.key}.txt`);
    const stored = path.join(config.uploadDir, `${crypto.randomBytes(16).toString("hex")}.txt`);
    fs.copyFileSync(source, stored);
    const app = await createApplicationRecord({
      applicantId: user._id,
      applicationType: p.applicationType,
      coApplicants: p.coApplicants || [],
      title: p.title,
      abstract: p.abstract,
      description: p.description,
      claims: p.claims,
      documentPath: stored,
      documentName: `${p.key}.txt`,
      documentHash: await sha256File(stored),
      filingTimestamp: new Date(p.filingDate),
      ownerAddress: ownerAddressFor(user),
      sampleKey: p.key,
    });
    applications[p.key] = app.applicationId;
    created.push(p.key);
  }
  return { applications, created, alreadyLoaded: created.length === 0 };
}

/** Wipes the database and uploads, deploys a fresh contract and re-seeds users. */
async function reset({ config, blockchain, withSample = false }) {
  await dropAll();
  clearUploads(config.uploadDir);
  const contractAddress = await blockchain.deployFresh();
  await seedUsers(config);
  const sample = withSample ? await loadSample(config) : null;
  return { contractAddress, sample };
}

module.exports = { SEED_USERS, seedUsers, loadSample, reset };
