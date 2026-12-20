const axios = require("axios");
const { E } = require("../errors");

/** Client for the Python TF-IDF similarity service. AI suggests; it never decides. */
function createSimilarityClient(config) {
  const http = axios.create({ baseURL: config.similarityUrl, timeout: 20000 });

  return {
    async evaluate(application, corpus) {
      try {
        const { data } = await http.post("/similarity/evaluate", { application, corpus });
        return data;
      } catch (e) {
        throw E.similarityDown(`The similarity service is not reachable (${e.code || e.message})`);
      }
    },
    async health() {
      try {
        const { data } = await http.get("/health", { timeout: 3000 });
        return data && data.status === "ok";
      } catch (e) {
        return false;
      }
    },
  };
}

module.exports = { createSimilarityClient };
