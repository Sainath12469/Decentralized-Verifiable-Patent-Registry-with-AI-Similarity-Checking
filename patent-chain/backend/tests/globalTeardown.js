module.exports = async () => {
  if (globalThis.__HARDHAT_NODE__) {
    try {
      globalThis.__HARDHAT_NODE__.kill();
    } catch (e) {
      /* already gone */
    }
  }
  if (globalThis.__MONGO__) await globalThis.__MONGO__.stop();
};
