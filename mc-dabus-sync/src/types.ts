export type TSyncEntity =
  | "categories"
  | "attributes"
  | "products"
  | "inventory";
export type TSyncMode = "delta" | "full";
export type TSyncAction = "ingest" | "push" | "full_pipeline";
export type TConnectionMode = "direct" | "proxy";

export type TPublicTenantConfig = {
  projectKey: string;
  sandbox: string;
  systemCode: string;
  dabus: {
    mode: "local" | "external";
    baseUrl: string;
    oauthTokenUrl: string;
    clientId: string;
    hasClientSecret: boolean;
    clientSecretPreview: string;
  };
  magento: {
    baseUrl: string;
    storeCode: string;
    allowInsecureTls: boolean;
    pageSize: number;
    consumerKey: string;
    adminUsername: string;
    hasToken: boolean;
    tokenPreview: string;
    hasConsumerSecret: boolean;
    consumerSecretPreview: string;
    hasAccessTokenSecret: boolean;
    accessTokenSecretPreview: string;
    hasAdminPassword: boolean;
  };
  commercetools: {
    apiUrl: string;
    authUrl: string;
    clientId: string;
    hasClientSecret: boolean;
    clientSecretPreview: string;
    currencyCode: string;
    country: string;
    locale: string;
    productTypeKey: string;
    publishAutomatically: boolean;
  };
  schedule: {
    enabled: boolean;
    intervalMinutes: number;
    mode: TSyncMode;
    maxPages: number;
    entities: TSyncEntity[];
    categoryCodes: string[];
    includeSubcategories: boolean;
    lastIngestAt: string | null;
    lastCtSyncAt: string | null;
    lastStatus: string;
  };
};

export type TCategoryOption = {
  code: string;
  parent_code: string | null;
  name: string;
  pathLabel: string;
  level: number;
  position: number;
};

export type TDaBusCounts = {
  attributes: number;
  categories: number;
  products: number;
  configurableProducts: number;
  inventorySources: number;
  inventorySourceItems: number;
};

export type TSyncErrorItem = {
  entity: string;
  key: string;
  message: string;
};

export type TSyncLogEntry = {
  ts: string;
  level: string;
  stage: string;
  message: string;
};

export type TServerLogEntry = {
  ts: string;
  level: string;
  source: string;
  projectKey?: string | null;
  message: string;
};

export type TActiveSyncRun = {
  runId: string;
  projectKey: string;
  action: TSyncAction;
  mode: TSyncMode;
  trigger: string;
  categoryCodes?: string[];
  status: "running";
  currentStep: string;
  startedAt: string;
  lastUpdatedAt: string;
  elapsedMs: number;
  logs: TSyncLogEntry[];
};

export type TSyncRunRecord = {
  runId: string;
  projectKey: string;
  action: TSyncAction;
  mode: TSyncMode;
  trigger: string;
  categoryCodes?: string[];
  status: "success" | "partial" | "error" | "running" | "cancelled";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  ingestSummary: {
    attributes?: number;
    categories?: number;
    products?: number;
    configurableProducts?: number;
    inventorySourceItems?: number;
  } | null;
  ctSummary: {
    categoriesSynced?: number;
    attributesEnsured?: number;
    productsSynced?: number;
    inventorySynced?: number;
    failedCount?: number;
  } | null;
  errors: TSyncErrorItem[];
  logs?: TSyncLogEntry[];
};

export type TOverviewResponse = {
  tenant: TPublicTenantConfig;
  counts: TDaBusCounts;
  isRunning: boolean;
  activeRun?: TActiveSyncRun | null;
  recentRuns: TSyncRunRecord[];
};

export type TLogsResponse = {
  runs: TSyncRunRecord[];
  activeRun?: TActiveSyncRun | null;
  serverLogs?: TServerLogEntry[];
};

export type TConnectionTestResponse = {
  magento: { ok: boolean; message: string };
  dabus: { ok: boolean; message: string };
  commercetools: { ok: boolean; message: string };
};
