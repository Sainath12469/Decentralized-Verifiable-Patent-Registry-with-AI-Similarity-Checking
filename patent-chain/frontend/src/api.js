import axios from "axios";

export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api/v1";

export const api = axios.create({
  baseURL: API_URL,
  timeout: 30000,
});

api.interceptors.request.use((cfg) => {
  const token = localStorage.getItem("pc_token");
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

export function getErrorMessage(err) {
  if (err && err.response && err.response.data && err.response.data.error) {
    const { code, message } = err.response.data.error;
    return code ? `${code}: ${message}` : message;
  }
  return (err && err.message) || "Request failed";
}

export function formatDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch {
    return String(iso);
  }
}

export function shortHash(h, left = 10, right = 8) {
  if (!h) return "—";
  if (h.length <= left + right + 3) return h;
  return `${h.slice(0, left)}...${h.slice(-right)}`;
}

// Public Hardhat test accounts #1 (PAO) and #2 (wrong signer demo) — LOCAL TEST KEYS ONLY.
export const DEMO_PAO_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
export const DEMO_WRONG_KEY =
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
