import { PERMISSIONS, entryPointUriPath } from "./src/constants";

/**
 * @type {import('@commercetools-frontend/application-config').ConfigOptionsForCustomApplication}
 */
const config = {
  name: "DaBus Sync",
  description:
    "Configure Magento/DaBus connections, schedule automatic catalog syncs, and monitor sync logs per project.",
  entryPointUriPath,
  cloudIdentifier: "gcp-au",
  env: {
    development: {
      initialProjectKey: "namnx-011226",
    },
    production: {
      applicationId: "${env:MC_APPLICATION_ID}",
      url: "${env:APP_URL}",
    },
  },
  additionalEnv: {
    dabusBackendUrl: "${env:DABUS_BACKEND_URL}",
  },
  headers: {
    csp: {
      "connect-src": [
        "http://127.0.0.1:4000",
        "http://localhost:4000",
        "https:",
      ],
    },
  },
  oAuthScopes: {
    view: [
      "view_products",
      "view_categories",
      "view_types",
      "view_key_value_documents",
    ],
    manage: [
      "manage_products",
      "manage_categories",
      "manage_types",
      "manage_key_value_documents",
    ],
  },
  icon: "${path:@commercetools-frontend/assets/application-icons/rocket.svg}",
  mainMenuLink: {
    defaultLabel: "DaBus Sync",
    labelAllLocales: [{ locale: "en", value: "DaBus Sync" }],
    permissions: [PERMISSIONS.View],
  },
  submenuLinks: [
    {
      uriPath: "overview",
      defaultLabel: "Sync Dashboard",
      labelAllLocales: [{ locale: "en", value: "Sync Dashboard" }],
      permissions: [PERMISSIONS.View],
    },
    {
      uriPath: "settings",
      defaultLabel: "Schedule & Settings",
      labelAllLocales: [{ locale: "en", value: "Schedule & Settings" }],
      permissions: [PERMISSIONS.Manage],
    },
    {
      uriPath: "logs",
      defaultLabel: "Sync Logs",
      labelAllLocales: [{ locale: "en", value: "Sync Logs" }],
      permissions: [PERMISSIONS.View],
    },
  ],
};

export default config;
