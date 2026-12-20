/* Tiny dependency-free validation helpers.
 * Usage: const body = validate(req.body, { title: v.string({ min: 3, max: 200 }), ... }) */
const { E } = require("../errors");

const v = {
  string({ min = 1, max = 100000, optional = false, trim = true } = {}) {
    return (val, name) => {
      if (val === undefined || val === null || val === "") {
        if (optional) return undefined;
        throw E.badRequest(`${name} is required`);
      }
      if (typeof val !== "string") throw E.badRequest(`${name} must be text`);
      const s = trim ? val.trim() : val;
      if (s.length < min) throw E.badRequest(`${name} must be at least ${min} characters`);
      if (s.length > max) throw E.badRequest(`${name} must be at most ${max} characters`);
      return s;
    };
  },
  email() {
    return (val, name) => {
      const s = v.string({ max: 254 })(val, name).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw E.badRequest(`${name} must be a valid email address`);
      return s;
    };
  },
  password() {
    return (val, name) => {
      if (typeof val !== "string" || val.length < 8) {
        throw E.badRequest(`${name} must be at least 8 characters`);
      }
      if (val.length > 128) throw E.badRequest(`${name} must be at most 128 characters`);
      return val;
    };
  },
  oneOf(values, { optional = false } = {}) {
    return (val, name) => {
      if (val === undefined || val === null || val === "") {
        if (optional) return undefined;
        throw E.badRequest(`${name} is required (one of ${values.join(", ")})`);
      }
      if (!values.includes(val)) throw E.badRequest(`${name} must be one of ${values.join(", ")}`);
      return val;
    };
  },
  hex({ bytes, optional = false } = {}) {
    return (val, name) => {
      if (val === undefined || val === null || val === "") {
        if (optional) return undefined;
        throw E.badRequest(`${name} is required`);
      }
      const re = bytes ? new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`) : /^0x([0-9a-fA-F]{2})+$/;
      if (typeof val !== "string" || !re.test(val)) {
        throw E.badRequest(`${name} must be a 0x-prefixed hex string${bytes ? ` of ${bytes} bytes` : ""}`);
      }
      return val;
    };
  },
  ethAddress({ optional = false } = {}) {
    return (val, name) => {
      if (val === undefined || val === null || val === "") {
        if (optional) return undefined;
        throw E.badRequest(`${name} is required`);
      }
      if (typeof val !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(val)) {
        throw E.badRequest(`${name} must be an Ethereum address`);
      }
      return val;
    };
  },
  isoDate({ optional = false } = {}) {
    return (val, name) => {
      if (val === undefined || val === null || val === "") {
        if (optional) return undefined;
        throw E.badRequest(`${name} is required`);
      }
      const d = new Date(val);
      if (typeof val !== "string" || Number.isNaN(d.getTime())) {
        throw E.badRequest(`${name} must be an ISO date such as 2026-01-10T09:00:00Z`);
      }
      return d;
    };
  },
  positiveInt({ min = 1, max = 1000, optional = true, fallback } = {}) {
    return (val, name) => {
      if (val === undefined || val === "") {
        if (optional) return fallback;
        throw E.badRequest(`${name} is required`);
      }
      const n = Number(val);
      if (!Number.isInteger(n) || n < min || n > max) {
        throw E.badRequest(`${name} must be an integer between ${min} and ${max}`);
      }
      return n;
    };
  },
};

/** Validates `input` against `schema`; returns only the declared fields. */
function validate(input, schema) {
  const src = input && typeof input === "object" ? input : {};
  const out = {};
  for (const [name, rule] of Object.entries(schema)) {
    const val = rule(src[name], name);
    if (val !== undefined) out[name] = val;
  }
  return out;
}

module.exports = { v, validate };
