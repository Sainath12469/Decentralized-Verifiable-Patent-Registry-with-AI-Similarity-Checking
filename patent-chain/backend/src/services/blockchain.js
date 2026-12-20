/* Ethers wrapper around PatentRegistry. The blockchain RECORDS decisions; it never makes them.
 * Reads for the public /patents/* endpoints go straight to the chain (source of truth). */
const fs = require("fs");
const { ethers } = require("ethers");
const { E } = require("../errors");
const { chainIdOf } = require("./signature");

const STATUS_NAMES = [
  "NONE",
  "PENDING_CONFLICT_REVIEW",
  "APPROVED_PAO_SIGNED",
  "APPROVED_FILING_PRIORITY",
  "APPROVED_SIMILAR",
  "INVALID",
];
const DECISION_NAMES = ["NONE", "APPROVE", "PRIORITY", "FLAG", "OVERLAP_PROVED", "SIMILAR_NOT_SAME"];

const iso = (unix) => new Date(Number(unix) * 1000).toISOString();

function revertMessage(e) {
  const m =
    e.reason ||
    (e.revert && e.revert.args && e.revert.args[0]) ||
    (e.info && e.info.error && e.info.error.message) ||
    e.shortMessage ||
    e.message ||
    "transaction reverted";
  return String(m).replace(/^.*reverted with reason string '(.*)'.*$/, "$1");
}

class Blockchain {
  constructor(config, { applicationModel } = {}) {
    this.config = config;
    this.Application = applicationModel || require("../models/Application");
    this.network = ethers.Network.from(config.chainId);
    this.provider = new ethers.JsonRpcProvider(config.rpcUrl, this.network, {
      staticNetwork: this.network,
      pollingInterval: 100,
      batchMaxCount: 1,
      cacheTimeout: -1,
    });
    this.wallet = new ethers.Wallet(config.backendPrivateKey, this.provider);
    this.contract = null;
    this.address = "";
    this.paoAddress = config.paoAddress;
    this._queue = Promise.resolve();
    if (config.contractAddress) this.attach(config.contractAddress);
  }

  loadArtifact() {
    if (!fs.existsSync(this.config.artifactPath)) {
      throw new Error(
        `Contract artifact not found at ${this.config.artifactPath}. Run "npm run compile" in contracts first.`
      );
    }
    return JSON.parse(fs.readFileSync(this.config.artifactPath, "utf8"));
  }

  attach(address) {
    this.address = address;
    this.contract = new ethers.Contract(address, this.loadArtifact().abi, this.wallet);
  }

  /** Deploys a brand-new PatentRegistry (backend = writer, PAO from config). Used by /demo/reset. */
  async deployFresh() {
    const artifact = this.loadArtifact();
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, this.wallet);
    const c = await this._serial(async () => {
      const deployed = await factory.deploy(this.wallet.address, this.paoAddress);
      await deployed.waitForDeployment();
      return deployed;
    });
    const address = await c.getAddress();
    this.attach(address);
    try {
      fs.writeFileSync(
        this.config.deploymentPath,
        JSON.stringify(
          {
            address,
            backend: this.wallet.address,
            pao: this.paoAddress,
            chainId: this.config.chainId,
            deployedAt: new Date().toISOString(),
          },
          null,
          2
        )
      );
    } catch (e) {
      /* deployment.json is a convenience for CLI tools; not fatal */
    }
    return address;
  }

  _serial(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = run.catch(() => {});
    return run;
  }

  requireContract() {
    if (!this.contract) throw E.server("Smart contract address is not configured");
    return this.contract;
  }

  /** Sends a write transaction (serialised) and returns { hash, gasUsed, latencyMs }. */
  async _write(label, call) {
    const contract = this.requireContract();
    return this._serial(async () => {
      const started = Date.now();
      try {
        const tx = await call(contract);
        const receipt = await tx.wait();
        return {
          label,
          hash: receipt.hash,
          gasUsed: Number(receipt.gasUsed),
          latencyMs: Date.now() - started,
          at: new Date(),
        };
      } catch (e) {
        throw E.chainRevert(`${label} failed on chain: ${revertMessage(e)}`);
      }
    });
  }

  registerPatent({ applicationId, owner, docHash, filingTs, decision }) {
    return this._write("registerPatent", (c) =>
      c.registerPatent(chainIdOf(applicationId), owner, docHash, filingTs, decision)
    );
  }

  approveByPriority({ applicationId, owner, docHash, filingTs, otherId }) {
    return this._write("approveByPriority", (c) =>
      c.approveByPriority(chainIdOf(applicationId), owner, docHash, filingTs, chainIdOf(otherId))
    );
  }

  flagPending({ applicationId, otherId }) {
    return this._write("flagPending", (c) => c.flagPending(chainIdOf(applicationId), chainIdOf(otherId)));
  }

  recordPending({ applicationId, owner, docHash, filingTs, otherId }) {
    return this._write("recordPending", (c) =>
      c.recordPending(chainIdOf(applicationId), owner, docHash, filingTs, chainIdOf(otherId))
    );
  }

  applyDecision({ applicationId, decisionType, referenceId, decision }) {
    return this._write("applyDecision", (c) =>
      c.applyDecision(
        chainIdOf(applicationId),
        DECISION_NAMES.indexOf(decisionType),
        chainIdOf(referenceId),
        decision
      )
    );
  }

  // ------------------------------------------------------------------ reads

  async computeDigest(id, docHash, t, ref, nonce, issuedAt) {
    return this.requireContract().computeDigest(id, docHash, t, ref, nonce, issuedAt);
  }

  async exists(applicationId) {
    return this.requireContract().exists(chainIdOf(applicationId));
  }

  async verify(applicationId) {
    return this.requireContract().verify(chainIdOf(applicationId));
  }

  /** Maps an on-chain id hash back to a readable application id ("" for the zero hash). */
  async resolveId(hash) {
    if (!hash || hash === ethers.ZeroHash) return "";
    const app = await this.Application.findOne({ chainId: hash }).select("applicationId");
    return app ? app.applicationId : hash;
  }

  /** Raw on-chain record decoded to plain JSON, or null if there is none. */
  async getPatent(applicationId) {
    const p = await this.requireContract().getPatent(chainIdOf(applicationId));
    const status = Number(p.status);
    if (status === 0) return null;
    return {
      applicationId,
      status: STATUS_NAMES[status],
      docHash: p.docHash,
      owner: p.owner,
      filingTimestamp: Number(p.filingTimestamp),
      filingDate: iso(p.filingTimestamp),
      conflictsWith: await this.resolveId(p.conflictsWith),
      supersededBy: await this.resolveId(p.supersededBy),
    };
  }

  async getHistory(applicationId) {
    const entries = await this.requireContract().getHistory(chainIdOf(applicationId));
    const out = [];
    for (const h of entries) {
      out.push({
        status: STATUS_NAMES[Number(h.status)],
        decisionType: DECISION_NAMES[Number(h.decisionType)],
        decisionHash: h.decisionHash,
        reference: await this.resolveId(h.ref),
        timestamp: Number(h.timestamp),
        at: iso(h.timestamp),
        signature: h.signature,
      });
    }
    return out;
  }

  async usedNonce(nonce) {
    return this.requireContract().usedNonce(nonce);
  }

  async health() {
    try {
      await this.provider.getBlockNumber();
      return true;
    } catch (e) {
      return false;
    }
  }

  async blockTimestamp() {
    const b = await this.provider.getBlock("latest");
    return b.timestamp;
  }
}

module.exports = { Blockchain, STATUS_NAMES, DECISION_NAMES, revertMessage };
