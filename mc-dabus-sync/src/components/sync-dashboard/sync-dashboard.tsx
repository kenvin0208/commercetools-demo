import { useCallback, useEffect, useState } from "react";
import { ApplicationPageTitle } from "@commercetools-frontend/application-shell";
import { useApplicationContext } from "@commercetools-frontend/application-shell-connectors";
import { useIsAuthorized } from "@commercetools-frontend/permissions";
import { useShowNotification } from "@commercetools-frontend/actions-global";
import { DOMAINS } from "@commercetools-frontend/constants";
import Card from "@commercetools-uikit/card";
import CheckboxInput from "@commercetools-uikit/checkbox-input";
import Grid from "@commercetools-uikit/grid";
import LoadingSpinner from "@commercetools-uikit/loading-spinner";
import { ContentNotification } from "@commercetools-uikit/notifications";
import PrimaryButton from "@commercetools-uikit/primary-button";
import SecondaryButton from "@commercetools-uikit/secondary-button";
import SelectField from "@commercetools-uikit/select-field";
import Spacings from "@commercetools-uikit/spacings";
import Stamp, { type TTone } from "@commercetools-uikit/stamp";
import Text from "@commercetools-uikit/text";
import { Link as RouterLink } from "react-router-dom";
import { PERMISSIONS } from "../../constants";
import { useDaBusApi } from "../../hooks/use-dabus-api";
import type {
  TCategoryOption,
  TConnectionTestResponse,
  TOverviewResponse,
  TSyncAction,
  TSyncEntity,
  TSyncMode,
  TSyncRunRecord,
} from "../../types";

const ENTITY_OPTIONS: { value: TSyncEntity; label: string }[] = [
  { value: "categories", label: "Categories" },
  { value: "attributes", label: "Attributes" },
  { value: "products", label: "Products & Prices" },
  { value: "inventory", label: "Inventory / Stock" },
];

const PAGE_LIMIT_OPTIONS = [
  { value: "1", label: "Quick Test (1 page / up to 100 SKUs)" },
  { value: "5", label: "Sample Batch (5 pages / up to 500 SKUs)" },
  { value: "0", label: "All Records (Full catalog)" },
];

function statusTone(status?: string): TTone {
  switch (status) {
    case "success":
      return "positive";
    case "partial":
      return "warning";
    case "error":
      return "critical";
    case "running":
      return "information";
    default:
      return "secondary";
  }
}

function formatDateTime(value?: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function SyncDashboard() {
  const projectKey = useApplicationContext((ctx) => ctx.project?.key ?? "");
  const canManage = useIsAuthorized({
    demandedPermissions: [PERMISSIONS.Manage],
  });
  const showNotification = useShowNotification();
  const api = useDaBusApi();

  const [overview, setOverview] = useState<TOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runningAction, setRunningAction] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [connectionResult, setConnectionResult] =
    useState<TConnectionTestResponse | null>(null);
  const [selectedEntities, setSelectedEntities] = useState<TSyncEntity[]>([
    "categories",
    "attributes",
    "products",
    "inventory",
  ]);
  const [maxPages, setMaxPages] = useState("1");
  const [categories, setCategories] = useState<TCategoryOption[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(false);
  const [selectedCategoryCodes, setSelectedCategoryCodes] = useState<string[]>(
    []
  );
  const [includeSubcategories, setIncludeSubcategories] = useState(true);

  const loadCategories = useCallback(
    async (refresh = false) => {
      setLoadingCategories(true);
      try {
        const res = await api.getCategories(refresh);
        setCategories(res.categories || []);
      } catch (error) {
        if (refresh) {
          showNotification({
            domain: DOMAINS.SIDE,
            kind: "error",
            text:
              error instanceof Error
                ? error.message
                : "Unable to load categories.",
          });
        }
      } finally {
        setLoadingCategories(false);
      }
    },
    [api, showNotification]
  );

  const fetchOverview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.getOverview();
      setOverview(data);
      setSelectedCategoryCodes(data.tenant.schedule.categoryCodes || []);
      setIncludeSubcategories(
        data.tenant.schedule.includeSubcategories ?? true
      );
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Unable to reach DaBus sync server."
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void fetchOverview();
    void loadCategories(false);
  }, [fetchOverview, loadCategories]);

  const toggleEntity = (entity: TSyncEntity) => {
    setSelectedEntities((prev) =>
      prev.includes(entity)
        ? prev.filter((item) => item !== entity)
        : [...prev, entity]
    );
  };

  const handleTestConnections = async () => {
    setTesting(true);
    try {
      const res = await api.testConnection();
      setConnectionResult(res);
    } catch (error) {
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "error",
        text:
          error instanceof Error ? error.message : "Connection test failed.",
      });
    } finally {
      setTesting(false);
    }
  };

  const handleRunSync = async (action: TSyncAction, mode: TSyncMode) => {
    if (selectedEntities.length === 0) {
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "warning",
        text: "Select at least one entity group to synchronize.",
      });
      return;
    }

    setRunningAction(`${action}:${mode}`);
    try {
      const run: TSyncRunRecord = await api.triggerSync({
        action,
        mode,
        entities: selectedEntities,
        maxPages: Number(maxPages) || 0,
        categoryCodes: selectedCategoryCodes,
        includeSubcategories,
      });
      showNotification({
        domain: DOMAINS.SIDE,
        kind:
          run.status === "success"
            ? "success"
            : run.status === "partial"
            ? "warning"
            : "error",
        text: `Sync finished (${run.status}) in ${(
          run.durationMs / 1000
        ).toFixed(1)}s.`,
      });
      await fetchOverview();
    } catch (error) {
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "error",
        text: error instanceof Error ? error.message : "Sync execution failed.",
      });
    } finally {
      setRunningAction(null);
    }
  };

  return (
    <Spacings.Stack scale="l">
      <ApplicationPageTitle additionalParts={["Sync Dashboard"]} />

      <Spacings.Inline justifyContent="space-between" alignItems="center">
        <Spacings.Stack scale="xs">
          <Text.Headline as="h1">DaBus Catalog Sync</Text.Headline>
          <Text.Body tone="secondary">
            Project: <strong>{projectKey}</strong> — Backend:{" "}
            <strong>{api.connection.backendUrl}</strong> ({api.connection.mode})
          </Text.Body>
        </Spacings.Stack>

        <Spacings.Inline scale="s">
          <SecondaryButton
            label={testing ? "Testing..." : "Test Connections"}
            isDisabled={testing}
            onClick={() => void handleTestConnections()}
          />
          <SecondaryButton
            label="Refresh"
            isDisabled={loading}
            onClick={() => void fetchOverview()}
          />
          <RouterLink to={`/${projectKey}/dabus-sync/logs`}>
            <SecondaryButton label="Sync & Debug Logs" />
          </RouterLink>
          <RouterLink to={`/${projectKey}/dabus-sync/settings`}>
            <SecondaryButton label="Schedule & Settings" />
          </RouterLink>
        </Spacings.Inline>
      </Spacings.Inline>

      {loadError ? (
        <ContentNotification type="error">
          <Spacings.Stack scale="xs">
            <Text.Body isBold>
              Cannot connect to the DaBus Sync Backend
            </Text.Body>
            <Text.Body>{loadError}</Text.Body>
            <Text.Detail>
              Ensure your DaBus backend URL is configured in{" "}
              <RouterLink to={`/${projectKey}/dabus-sync/settings`}>
                Schedule & Settings
              </RouterLink>{" "}
              or inspect details in{" "}
              <RouterLink to={`/${projectKey}/dabus-sync/logs`}>
                Sync &amp; Diagnostic Logs
              </RouterLink>
              .
            </Text.Detail>
          </Spacings.Stack>
        </ContentNotification>
      ) : null}

      {overview?.activeRun ? (
        <ContentNotification type="info">
          <Spacings.Inline justifyContent="space-between" alignItems="center">
            <Text.Body>
              Sync in progress ({overview.activeRun.action}):{" "}
              <strong>{overview.activeRun.currentStep}</strong>
            </Text.Body>
            <RouterLink to={`/${projectKey}/dabus-sync/logs`}>
              <SecondaryButton label="View Live Logs / Cancel" />
            </RouterLink>
          </Spacings.Inline>
        </ContentNotification>
      ) : null}

      {connectionResult ? (
        <Card type="flat" theme="light">
          <Spacings.Stack scale="s">
            <Text.Subheadline as="h4">Connection Diagnostics</Text.Subheadline>
            <Grid
              gridGap="16px"
              gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))"
            >
              <Spacings.Stack scale="xs">
                <Stamp
                  tone={connectionResult.magento.ok ? "positive" : "critical"}
                  label={`Magento: ${
                    connectionResult.magento.ok ? "Connected" : "Error"
                  }`}
                />
                <Text.Detail>{connectionResult.magento.message}</Text.Detail>
              </Spacings.Stack>
              <Spacings.Stack scale="xs">
                <Stamp
                  tone={connectionResult.dabus.ok ? "positive" : "critical"}
                  label={`DaBus: ${
                    connectionResult.dabus.ok ? "Ready" : "Error"
                  }`}
                />
                <Text.Detail>{connectionResult.dabus.message}</Text.Detail>
              </Spacings.Stack>
              <Spacings.Stack scale="xs">
                <Stamp
                  tone={
                    connectionResult.commercetools.ok ? "positive" : "critical"
                  }
                  label={`commercetools: ${
                    connectionResult.commercetools.ok ? "Connected" : "Error"
                  }`}
                />
                <Text.Detail>
                  {connectionResult.commercetools.message}
                </Text.Detail>
              </Spacings.Stack>
            </Grid>
          </Spacings.Stack>
        </Card>
      ) : null}

      {loading && !overview ? (
        <LoadingSpinner>Loading DaBus sync overview...</LoadingSpinner>
      ) : overview ? (
        <>
          <Grid
            gridGap="16px"
            gridTemplateColumns="repeat(auto-fit, minmax(210px, 1fr))"
          >
            <Card type="raised">
              <Spacings.Stack scale="xs">
                <Text.Detail tone="secondary">Magento Source</Text.Detail>
                <Text.Subheadline as="h4">
                  {overview.tenant.magento.baseUrl || "Not configured"}
                </Text.Subheadline>
                <Text.Detail>
                  Store: {overview.tenant.magento.storeCode} · Instance:{" "}
                  {overview.tenant.sandbox}/{overview.tenant.systemCode}
                </Text.Detail>
              </Spacings.Stack>
            </Card>

            <Card type="raised">
              <Spacings.Stack scale="xs">
                <Text.Detail tone="secondary">DaBus Staging Counts</Text.Detail>
                <Text.Subheadline as="h4">
                  {overview.counts.products} Products ·{" "}
                  {overview.counts.categories} Categories
                </Text.Subheadline>
                <Text.Detail>
                  {overview.counts.attributes} Attributes ·{" "}
                  {overview.counts.inventorySourceItems} Stock records
                </Text.Detail>
              </Spacings.Stack>
            </Card>

            <Card type="raised">
              <Spacings.Stack scale="xs">
                <Text.Detail tone="secondary">Auto Schedule</Text.Detail>
                <Spacings.Inline alignItems="center" scale="s">
                  <Stamp
                    tone={
                      overview.tenant.schedule.enabled
                        ? "positive"
                        : "secondary"
                    }
                    label={
                      overview.tenant.schedule.enabled
                        ? `Every ${overview.tenant.schedule.intervalMinutes} min`
                        : "Manual only"
                    }
                  />
                  <Stamp
                    tone={statusTone(overview.tenant.schedule.lastStatus)}
                    label={`Last: ${overview.tenant.schedule.lastStatus}`}
                  />
                </Spacings.Inline>
                <Text.Detail>
                  Last CT Sync:{" "}
                  {formatDateTime(overview.tenant.schedule.lastCtSyncAt)}
                </Text.Detail>
              </Spacings.Stack>
            </Card>
          </Grid>

          <Card type="raised">
            <Spacings.Stack scale="m">
              <Text.Subheadline as="h4">Run Synchronization</Text.Subheadline>
              <Text.Body tone="secondary">
                Choose what data to include and a batch limit before running a
                manual sync.
              </Text.Body>

              <Spacings.Inline scale="m">
                {ENTITY_OPTIONS.map((opt) => (
                  <CheckboxInput
                    key={opt.value}
                    isChecked={selectedEntities.includes(opt.value)}
                    onChange={() => toggleEntity(opt.value)}
                  >
                    {opt.label}
                  </CheckboxInput>
                ))}
              </Spacings.Inline>

              <Grid
                gridGap="16px"
                gridTemplateColumns="repeat(auto-fit, minmax(280px, 1fr))"
              >
                <SelectField
                  title="Batch / Page Limit (100 SKUs per page)"
                  value={maxPages}
                  options={PAGE_LIMIT_OPTIONS}
                  onChange={(event) => setMaxPages(String(event.target.value))}
                />

                <Spacings.Stack scale="xs">
                  <SelectField
                    title="Filter Products by Category (optional)"
                    hint={
                      selectedCategoryCodes.length > 0
                        ? `Syncing products in ${selectedCategoryCodes.length} selected category(ies).`
                        : "Leave empty to sync products across all categories."
                    }
                    placeholder="All categories (no filter)"
                    isMulti
                    isSearchable
                    isClearable
                    value={selectedCategoryCodes}
                    options={categories.map((cat) => ({
                      value: cat.code,
                      label: `${cat.pathLabel} (${cat.code})`,
                    }))}
                    onChange={(event) =>
                      setSelectedCategoryCodes(
                        Array.isArray(event.target.value)
                          ? event.target.value
                          : []
                      )
                    }
                  />
                  <Spacings.Inline
                    justifyContent="space-between"
                    alignItems="center"
                  >
                    <CheckboxInput
                      isChecked={includeSubcategories}
                      onChange={() => setIncludeSubcategories((prev) => !prev)}
                    >
                      Include subcategories
                    </CheckboxInput>
                    <SecondaryButton
                      label={
                        loadingCategories
                          ? "Loading Categories..."
                          : "Load Categories from Magento"
                      }
                      isDisabled={loadingCategories}
                      onClick={() => void loadCategories(true)}
                    />
                  </Spacings.Inline>
                </Spacings.Stack>
              </Grid>

              <Spacings.Inline scale="s">
                <PrimaryButton
                  label={
                    runningAction === "full_pipeline:delta"
                      ? "Syncing Changes..."
                      : "Sync Latest Changes (Delta)"
                  }
                  isDisabled={
                    !canManage || Boolean(runningAction) || overview.isRunning
                  }
                  onClick={() => void handleRunSync("full_pipeline", "delta")}
                />
                <SecondaryButton
                  label={
                    runningAction === "full_pipeline:full"
                      ? "Running Full Sync..."
                      : "Full Sync (Magento → DaBus → CT)"
                  }
                  isDisabled={
                    !canManage || Boolean(runningAction) || overview.isRunning
                  }
                  onClick={() => void handleRunSync("full_pipeline", "full")}
                />
                <SecondaryButton
                  label={
                    runningAction === "ingest:full"
                      ? "Pulling..."
                      : "1. Pull Magento → DaBus"
                  }
                  isDisabled={
                    !canManage || Boolean(runningAction) || overview.isRunning
                  }
                  onClick={() => void handleRunSync("ingest", "full")}
                />
                <SecondaryButton
                  label={
                    runningAction === "push:full"
                      ? "Pushing..."
                      : "2. Push DaBus → commercetools"
                  }
                  isDisabled={
                    !canManage || Boolean(runningAction) || overview.isRunning
                  }
                  onClick={() => void handleRunSync("push", "full")}
                />
              </Spacings.Inline>
            </Spacings.Stack>
          </Card>

          <Card type="raised">
            <Spacings.Stack scale="s">
              <Spacings.Inline
                justifyContent="space-between"
                alignItems="center"
              >
                <Text.Subheadline as="h4">Recent Runs</Text.Subheadline>
                <RouterLink to={`/${projectKey}/dabus-sync/logs`}>
                  <SecondaryButton label="View All Logs" />
                </RouterLink>
              </Spacings.Inline>

              {overview.recentRuns.length === 0 ? (
                <Text.Body tone="secondary">
                  No sync runs recorded for this project yet.
                </Text.Body>
              ) : (
                <Spacings.Stack scale="xs">
                  {overview.recentRuns.map((run) => (
                    <Spacings.Inline
                      key={run.runId}
                      justifyContent="space-between"
                      alignItems="center"
                    >
                      <Spacings.Inline scale="s" alignItems="center">
                        <Stamp
                          tone={statusTone(run.status)}
                          label={run.status.toUpperCase()}
                        />
                        <Text.Body>
                          {run.action} ({run.mode}) · {run.trigger}
                          {run.categoryCodes && run.categoryCodes.length > 0
                            ? ` · categories: ${run.categoryCodes.join(", ")}`
                            : ""}
                        </Text.Body>
                      </Spacings.Inline>
                      <Text.Detail tone="secondary">
                        {formatDateTime(run.finishedAt)} ·{" "}
                        {run.ctSummary?.productsSynced ??
                          run.ingestSummary?.products ??
                          0}{" "}
                        products · {run.errors.length} errors
                      </Text.Detail>
                    </Spacings.Inline>
                  ))}
                </Spacings.Stack>
              )}
            </Spacings.Stack>
          </Card>
        </>
      ) : null}
    </Spacings.Stack>
  );
}
