process.env.ENABLE_NEW_JSX_TRANSFORM = "true";

const mcAppConfig = require("@commercetools-frontend/eslint-config-mc-app");

module.exports = [
  { ignores: ["public/**", "dist/**", "node_modules/**"] },
  ...mcAppConfig,
  {
    files: ["eslint.config.js", "jest.test.config.js", "intl-formatter.js"],
    rules: { "import/extensions": "off" },
  },
];
