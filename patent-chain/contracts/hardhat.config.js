require("@nomicfoundation/hardhat-toolbox");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      viaIR: true,
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    hardhat: { chainId: 31337 },
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS !== "false",
    noColors: true,
    outputFile: "gas-report.txt",
    currency: "USD",
  },
  mocha: { timeout: 120000 },
};
