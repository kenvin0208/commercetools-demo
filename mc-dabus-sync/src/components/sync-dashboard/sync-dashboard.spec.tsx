import { rest } from "msw";
import { setupServer } from "msw/node";
import {
  mapResourceAccessToAppliedPermissions,
  screen,
  waitFor,
} from "@commercetools-frontend/application-shell/test-utils";
import { PERMISSIONS } from "../../constants";
import { renderApplicationWithRoutesAndRedux } from "../../test-utils";

const mockServer = setupServer();
afterEach(() => mockServer.resetHandlers());
beforeAll(() => {
  mockServer.listen({ onUnhandledRequest: "error" });
});
afterAll(() => {
  mockServer.close();
});

test("renders DaBus Sync dashboard with staging counts and recent runs", async () => {
  mockServer.use(
    rest.get(
      "http://127.0.0.1:4000/api/tenants/test-with-big-data/overview",
      (_req, res, ctx) =>
        res(
          ctx.json({
            tenant: {
              projectKey: "test-with-big-data",
              sandbox: "mitre10",
              systemCode: "au",
              dabus: {
                mode: "local",
                baseUrl: "",
                oauthTokenUrl: "",
                clientId: "",
                hasClientSecret: false,
                clientSecretPreview: "",
              },
              magento: {
                baseUrl: "https://au.mit.test",
                storeCode: "default",
                allowInsecureTls: true,
                pageSize: 100,
                consumerKey: "",
                adminUsername: "",
                hasToken: true,
                tokenPreview: "••••dxrn",
                hasConsumerSecret: false,
                consumerSecretPreview: "",
                hasAccessTokenSecret: false,
                accessTokenSecretPreview: "",
                hasAdminPassword: false,
              },
              commercetools: {
                apiUrl:
                  "https://api.australia-southeast1.gcp.commercetools.com",
                authUrl:
                  "https://auth.australia-southeast1.gcp.commercetools.com",
                clientId: "ct-client",
                hasClientSecret: true,
                clientSecretPreview: "••••1234",
                currencyCode: "AUD",
                country: "AU",
                locale: "en-AU",
                productTypeKey: "mitre10-product",
                publishAutomatically: true,
              },
              schedule: {
                enabled: true,
                intervalMinutes: 15,
                mode: "delta",
                maxPages: 1,
                entities: ["categories", "products"],
                categoryCodes: ["10"],
                includeSubcategories: true,
                lastIngestAt: null,
                lastCtSyncAt: "2026-12-23T04:00:00.000Z",
                lastStatus: "success",
              },
            },
            counts: {
              attributes: 25,
              categories: 18,
              products: 100,
              configurableProducts: 10,
              inventorySources: 1,
              inventorySourceItems: 100,
            },
            isRunning: false,
            recentRuns: [],
          })
        )
    ),
    rest.get(
      "http://127.0.0.1:4000/api/tenants/test-with-big-data/categories",
      (_req, res, ctx) =>
        res(
          ctx.json({
            categories: [
              {
                code: "10",
                parent_code: null,
                name: "Tools",
                pathLabel: "Tools",
                level: 0,
                position: 1,
              },
            ],
          })
        )
    )
  );

  renderApplicationWithRoutesAndRedux({
    route: "/test-with-big-data/dabus-sync/overview",
    project: {
      allAppliedPermissions: mapResourceAccessToAppliedPermissions([
        PERMISSIONS.View,
        PERMISSIONS.Manage,
      ]),
    },
  });

  await waitFor(() => {
    expect(screen.getByText("DaBus Catalog Sync")).toBeInTheDocument();
  });
  expect(await screen.findByText("https://au.mit.test")).toBeInTheDocument();
  expect(screen.getByText(/100 Products/i)).toBeInTheDocument();
  expect(await screen.findByText(/Tools \(10\)/i)).toBeInTheDocument();
});

test("renders live active sync logs, server logs, and client diagnostics on /logs", async () => {
  mockServer.use(
    rest.get(
      "http://127.0.0.1:4000/api/tenants/test-with-big-data/logs",
      (_req, res, ctx) =>
        res(
          ctx.json({
            activeRun: {
              runId: "run-active-1",
              projectKey: "test-with-big-data",
              action: "full_pipeline",
              mode: "delta",
              trigger: "manual",
              status: "running",
              currentStep: "[ingest:products] Fetching page 2",
              startedAt: "2026-12-23T07:00:00.000Z",
              lastUpdatedAt: new Date().toISOString(),
              elapsedMs: 4200,
              logs: [
                {
                  ts: "2026-12-23T07:00:01.000Z",
                  level: "info",
                  stage: "ingest:products",
                  message: "Fetching page 2",
                },
              ],
            },
            serverLogs: [
              {
                ts: "2026-12-23T07:00:01.000Z",
                level: "warn",
                source: "ct:retry",
                message: "Retrying after HTTP 429",
              },
            ],
            runs: [],
          })
        )
    )
  );

  renderApplicationWithRoutesAndRedux({
    route: "/test-with-big-data/dabus-sync/logs",
    project: {
      allAppliedPermissions: mapResourceAccessToAppliedPermissions([
        PERMISSIONS.View,
        PERMISSIONS.Manage,
      ]),
    },
  });

  expect(await screen.findByText(/SYNC IN PROGRESS/i)).toBeInTheDocument();
  expect(screen.getByText(/Back to Sync Dashboard/i)).toBeInTheDocument();
  expect(screen.getByText(/Retrying after HTTP 429/i)).toBeInTheDocument();
  expect(
    screen.getByText(/App & Network Diagnostics Log/i)
  ).toBeInTheDocument();
});
