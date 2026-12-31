/**
 * Пакеты для Microsoft Store: `electron-builder --win appx --config electron-builder.store.cjs`.
 * Подписывает их сам Store. Имя пакета и издателя выдаёт Partner Center (Product identity), они не секретные.
 *
 * STORE_APP=pos|accountant, STORE_PUBLISHER=CN=…, STORE_PUBLISHER_NAME, STORE_IDENTITY_POS, STORE_IDENTITY_ACCOUNTANT
 */
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");

const app = process.env.STORE_APP === "accountant" ? "accountant" : "pos";
const base = yaml.load(fs.readFileSync(path.join(__dirname, app === "pos" ? "electron-builder.yml" : "electron-builder.accountant.yml"), "utf8"));
const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
const { nsis: _nsis, publish: _publish, ...common } = base;

module.exports = {
  ...common,
  publish: null,
  // версия в Store не может начинаться с нуля
  extraMetadata: { ...common.extraMetadata, version: version.replace(/^0\./, "1.") },
  directories: { output: `release-store/${app}`, buildResources: `store/${app}` },
  win: { ...common.win, target: [{ target: "appx", arch: ["x64"] }] },
  appx: {
    applicationId: app === "pos" ? "MarketProPOS" : "MarketProAccountant",
    displayName: base.productName,
    identityName: process.env[`STORE_IDENTITY_${app.toUpperCase()}`] || `MarketPro.${app === "pos" ? "POS" : "Accountant"}`,
    publisher: process.env.STORE_PUBLISHER || "CN=MarketPro Test",
    publisherDisplayName: process.env.STORE_PUBLISHER_NAME || "MarketPro",
    backgroundColor: "transparent",
    languages: ["hy-AM", "ru-RU", "en-US"],
    showNameOnTiles: false,
    artifactName: `MarketPro-${app === "pos" ? "POS" : "Accountant"}-Store.appx`,
  },
};
