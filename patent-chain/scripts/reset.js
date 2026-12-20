/* Resets the running demo stack via POST /api/v1/demo/reset (DEMO_MODE only). */
const axios = require("axios");

const API = process.env.API_URL || "http://localhost:5000/api/v1";
const loadSample = process.argv.includes("--load-sample");

async function main() {
  const { data } = await axios.post(`${API}/demo/reset`, { loadSample }, { timeout: 60000 });
  console.log("Demo reset complete:", JSON.stringify(data, null, 2));
}

main().catch((err) => {
  if (err.response) {
    console.error(`Reset failed (HTTP ${err.response.status}):`, JSON.stringify(err.response.data));
  } else {
    console.error("Reset failed:", err.message);
  }
  process.exit(1);
});
