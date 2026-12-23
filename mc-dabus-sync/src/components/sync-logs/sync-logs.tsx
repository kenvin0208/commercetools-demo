import { useCallback, useEffect, useState } from "react";
import { ApplicationPageTitle } from "@commercetools-frontend/application-shell";
import { useApplicationContext } from "@commercetools-frontend/application-shell-connectors";
import { useShowNotification } from "@commercetools-frontend/actions-global";
import { DOMAINS } from "@commercetools-frontend/constants";
import Card from "@commercetools-uikit/card";
import DataTable, { type TColumn } from "@commercetools-uikit/data-table";
import FlatButton from "@commercetools-uikit/flat-button";
import { BackIcon } from "@commercetools-uikit/icons";
import LoadingSpinner from "@commercetools-uikit/loading-spinner";
import { ContentNotification } from "@commercetools-uikit/notifications";
import PrimaryButton from "@commercetools-uikit/primary-button";
import SecondaryButton from "@commercetools-uikit/secondary-button";
import Spacings from "@commercetools-uikit/spacings";
import Stamp, { type TTone } from "@commercetools-uikit/stamp";
import Text from "@commercetools-uikit/text";
import ToggleInput from "@commercetools-uikit/toggle-input";
import { Link as RouterLink } from "react-router-dom";
import { useDaBusApi } from "../../hooks/use-dabus-api";
import type {
  TActiveSyncRun,
  TServerLogEntry,
  TSyncRunRecord,
} from "../../types";
import { clearClientLogs, useClientLogs } from "../../utils/app-logger";

type TSyncRunRow = TSyncRunRecord & { id: string };

const COLUMNS: TColumn<TSyncRunRow>[] = [
  { key: "startedAt", label: "Started At" },
  { key: "action", label: "Operation" },
  { key: "mode", label: "Mode" },
  { key: "trigger", label: "Trigger" },
  { key: "summary", label: "Synced" },
  { key: "errors", label: "Errors" },
  { key: "duration", label: "Duration" },
  { key: "status", label: "Status" },
];

function toneForStatus(status: string): TTone {
  switch (status) {
    case "success":
      return "positive";
    case "partial":
    case "cancelled":
    case "timeout":
    case "warn":
      return "warning";
    case "error":
      return "critical";
    default:
      return "information";
  }
}

function formatTime(iso?: string): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleTimeString();
}

export default function SyncLogs() {
  const projectKey = useApplicationContext((ctx) => ctx.project?.key ?? "");
  const showNotification = useShowNotification();
  const api = useDaBusApi();
  const clientLogs = useClientLogs();

  const [runs, setRuns] = useState<TSyncRunRecord[]>([]);
  const [activeRun, setActiveRun] = useState<TActiveSyncRun | null>(null);
  const [serverLogs, setServerLogs] = useState<TServerLogEntry[]>([]);
  const [selectedRun, setSelectedRun] = useState<TSyncRunRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.getLogs();
      setRuns(data.runs || []);
      setActiveRun(data.activeRun || null);
      setServerLogs(data.serverLogs || []);
      if (data.runs.length > 0 && !selectedRun) {
        setSelectedRun(data.runs[0]);
      }
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Unable to fetch sync logs."
      );
    } finally {
      setLoading(false);
    }
  }, [api, selectedRun]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (!autoRefresh || !activeRun) return undefined;
    const timer = setInterval(() => {
      void loadLogs();
    }, 2500);
    return () => clearInterval(timer);
  }, [activeRun, autoRefresh, loadLogs]);

  const handleCancelActive = async () => {
    setCancelling(true);
    try {
      const res = await api.cancelSync();
      showNotification({
        domain: DOMAINS.SIDE,
        kind: res.cancelled ? "warning" : "info",
        text: res.cancelled
          ? "Stuck sync job was cancelled and unlocked."
          : res.message || "No active sync job running.",
      });
      await loadLogs();
    } catch (error) {
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to cancel sync.",
      });
    } finally {
      setCancelling(false);
    }
  };

  const handleRetryFailed = async (runId: string) => {
    setRetrying(true);
    try {
      const nextRun = await api.retryRun(runId);
      showNotification({
        domain: DOMAINS.SIDE,
        kind: nextRun.status === "success" ? "success" : "warning",
        text: `Retry finished with status ${nextRun.status}.`,
      });
      await loadLogs();
      setSelectedRun(nextRun);
    } catch (error) {
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "error",
        text: error instanceof Error ? error.message : "Retry failed.",
      });
    } finally {
      setRetrying(false);
    }
  };

  const handleCopyDebugReport = async () => {
    const report = JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        projectKey,
        connection: api.connection,
        loadError,
        activeRun,
        clientLogs,
        serverLogs: serverLogs.slice(0, 50),
      },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(report);
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "success",
        text: "Copied diagnostic report JSON to clipboard.",
      });
    } catch {
      showNotification({
        domain: DOMAINS.SIDE,
        kind: "error",
        text: "Clipboard copy not permitted in this browser context.",
      });
    }
  };

  const idleMs = activeRun
    ? Math.max(0, Date.now() - Date.parse(activeRun.lastUpdatedAt))
    : 0;
  const possiblyHung = Boolean(activeRun && idleMs > 45_000);

  return (
    <Spacings.Stack scale="l">
      <ApplicationPageTitle additionalParts={["Sync & Debug Logs"]} />

      <div>
        <FlatButton
          as={RouterLink}
          to={`/${projectKey}/dabus-sync/overview`}
          icon={<BackIcon />}
          label="Back to Sync Dashboard"
        />
      </div>

      <Spacings.Inline justifyContent="space-between" alignItems="center">
        <Spacings.Stack scale="xs">
          <Text.Headline as="h1">Sync & Diagnostic Logs</Text.Headline>
          <Text.Body tone="secondary">
            Live sync progress, stuck-job recovery, SKU errors, and browser API
            diagnostics for <strong>{projectKey}</strong>.
          </Text.Body>
        </Spacings.Stack>
        <Spacings.Inline scale="s" alignItems="center">
          <Spacings.Inline scale="xs" alignItems="center">
            <ToggleInput
              isChecked={autoRefresh}
              onChange={() => setAutoRefresh((prev) => !prev)}
            />
            <Text.Detail>Auto-poll while running</Text.Detail>
          </Spacings.Inline>
          <SecondaryButton
            label="Refresh Logs"
            isDisabled={loading}
            onClick={() => void loadLogs()}
          />
          <SecondaryButton
            label="Copy Debug Report"
            onClick={() => void handleCopyDebugReport()}
          />
        </Spacings.Inline>
      </Spacings.Inline>

      {loadError ? (
        <ContentNotification type="error">
          <Spacings.Stack scale="xs">
            <Text.Body isBold>Backend Server Logs Unavailable</Text.Body>
            <Text.Body>{loadError}</Text.Body>
            <Text.Detail>
              Check the <strong>App &amp; Network Diagnostics Log</strong> below
              to see exact request URLs, timeouts, or errors.
            </Text.Detail>
          </Spacings.Stack>
        </ContentNotification>
      ) : null}

      {activeRun ? (
        <Card type="raised">
          <Spacings.Stack scale="s">
            <Spacings.Inline justifyContent="space-between" alignItems="center">
              <Spacings.Inline scale="s" alignItems="center">
                <Stamp
                  tone={possiblyHung ? "warning" : "information"}
                  label={
                    possiblyHung ? "POSSIBLY HUNG / SLOW" : "SYNC IN PROGRESS"
                  }
                />
                <Text.Subheadline as="h4">
                  {activeRun.action} ({activeRun.mode}) · Elapsed{" "}
                  {(activeRun.elapsedMs / 1000).toFixed(0)}s
                </Text.Subheadline>
              </Spacings.Inline>
              <PrimaryButton
                label={cancelling ? "Cancelling..." : "Force Cancel / Unlock"}
                isDisabled={cancelling}
                onClick={() => void handleCancelActive()}
              />
            </Spacings.Inline>

            <Text.Body>
              <strong>Current step:</strong> {activeRun.currentStep}
            </Text.Body>
            <Text.Detail tone="secondary">
              Last activity: {formatTime(activeRun.lastUpdatedAt)} (
              {Math.round(idleMs / 1000)}s ago)
            </Text.Detail>

            <div
              style={{
                maxHeight: "220px",
                overflowY: "auto",
                padding: "8px 12px",
                background: "#f7f8fa",
                borderRadius: "4px",
                fontFamily: "monospace",
                fontSize: "12px",
              }}
            >
              {activeRun.logs.map((entry, idx) => (
                <div key={`${entry.ts}-${idx}`}>
                  [{formatTime(entry.ts)}] [{entry.level.toUpperCase()}] [
                  {entry.stage}] {entry.message}
                </div>
              ))}
            </div>
          </Spacings.Stack>
        </Card>
      ) : null}

      {loading && runs.length === 0 && !loadError ? (
        <LoadingSpinner>Loading sync logs...</LoadingSpinner>
      ) : runs.length === 0 && !loadError ? (
        <Card type="flat">
          <Text.Body tone="secondary">
            No sync executions have been recorded yet.
          </Text.Body>
        </Card>
      ) : runs.length > 0 ? (
        <>
          <DataTable<TSyncRunRow>
            columns={COLUMNS}
            rows={runs.map((run) => ({ ...run, id: run.runId }))}
            onRowClick={(row) => setSelectedRun(row)}
            itemRenderer={(item, column) => {
              switch (column.key) {
                case "startedAt":
                  return new Date(item.startedAt).toLocaleString();
                case "action":
                  return item.action;
                case "mode":
                  return item.mode;
                case "trigger":
                  return item.trigger;
                case "summary":
                  return `${
                    item.ctSummary?.productsSynced ??
                    item.ingestSummary?.products ??
                    0
                  } products / ${
                    item.ctSummary?.categoriesSynced ??
                    item.ingestSummary?.categories ??
                    0
                  } cats`;
                case "errors":
                  return String(item.errors.length);
                case "duration":
                  return `${(item.durationMs / 1000).toFixed(1)}s`;
                case "status":
                  return (
                    <Stamp
                      tone={toneForStatus(item.status)}
                      label={item.status.toUpperCase()}
                    />
                  );
                default:
                  return "";
              }
            }}
          />

          {selectedRun ? (
            <Card type="raised">
              <Spacings.Stack scale="s">
                <Spacings.Inline
                  justifyContent="space-between"
                  alignItems="center"
                >
                  <Text.Subheadline as="h4">
                    Run Details ({selectedRun.runId.slice(0, 8)})
                  </Text.Subheadline>
                  {selectedRun.errors.some(
                    (err) =>
                      err.entity === "product" || err.entity === "inventory"
                  ) ? (
                    <PrimaryButton
                      label={retrying ? "Retrying..." : "Retry Failed SKUs"}
                      isDisabled={retrying}
                      onClick={() => void handleRetryFailed(selectedRun.runId)}
                    />
                  ) : null}
                </Spacings.Inline>

                {selectedRun.categoryCodes &&
                selectedRun.categoryCodes.length > 0 ? (
                  <Text.Detail tone="secondary">
                    Category filter: {selectedRun.categoryCodes.join(", ")}
                  </Text.Detail>
                ) : null}

                {selectedRun.errors.length === 0 ? (
                  <Text.Body tone="positive">
                    All items in this run completed without errors.
                  </Text.Body>
                ) : (
                  <Spacings.Stack scale="xs">
                    <Text.Body isBold>
                      Errors ({selectedRun.errors.length})
                    </Text.Body>
                    {selectedRun.errors.map((err, idx) => (
                      <Text.Detail key={`${err.key}-${idx}`}>
                        <strong>
                          [{err.entity}] {err.key}:
                        </strong>{" "}
                        {err.message}
                      </Text.Detail>
                    ))}
                  </Spacings.Stack>
                )}

                {selectedRun.logs && selectedRun.logs.length > 0 ? (
                  <Spacings.Stack scale="xs">
                    <Text.Body isBold>
                      Step Execution Timeline ({selectedRun.logs.length})
                    </Text.Body>
                    <div
                      style={{
                        maxHeight: "240px",
                        overflowY: "auto",
                        padding: "8px 12px",
                        background: "#f7f8fa",
                        borderRadius: "4px",
                        fontFamily: "monospace",
                        fontSize: "12px",
                      }}
                    >
                      {selectedRun.logs.map((entry, idx) => (
                        <div key={`${entry.ts}-${idx}`}>
                          [{formatTime(entry.ts)}] [{entry.level.toUpperCase()}]
                          [{entry.stage}] {entry.message}
                        </div>
                      ))}
                    </div>
                  </Spacings.Stack>
                ) : null}
              </Spacings.Stack>
            </Card>
          ) : null}
        </>
      ) : null}

      {serverLogs.length > 0 ? (
        <Card type="raised">
          <Spacings.Stack scale="s">
            <Text.Subheadline as="h4">
              Backend Server Activity Log (Last {serverLogs.length})
            </Text.Subheadline>
            <div
              style={{
                maxHeight: "220px",
                overflowY: "auto",
                padding: "8px 12px",
                background: "#f7f8fa",
                borderRadius: "4px",
                fontFamily: "monospace",
                fontSize: "12px",
              }}
            >
              {serverLogs.map((entry, idx) => (
                <div key={`${entry.ts}-${idx}`}>
                  [{formatTime(entry.ts)}] [{entry.level.toUpperCase()}] [
                  {entry.source}] {entry.message}
                </div>
              ))}
            </div>
          </Spacings.Stack>
        </Card>
      ) : null}

      <Card type="raised">
        <Spacings.Stack scale="s">
          <Spacings.Inline justifyContent="space-between" alignItems="center">
            <Text.Subheadline as="h4">
              App &amp; Network Diagnostics Log (Client / Errors / Pending)
            </Text.Subheadline>
            <SecondaryButton
              label="Clear Client Logs"
              onClick={clearClientLogs}
            />
          </Spacings.Inline>
          <Text.Detail tone="secondary">
            Tracks live API calls, timeouts, network/CORS failures, and browser
            JS errors — available even if the backend server is unreachable.
          </Text.Detail>

          {clientLogs.length === 0 ? (
            <Text.Body tone="secondary">
              No client requests or errors recorded in this session yet.
            </Text.Body>
          ) : (
            <Spacings.Stack scale="xs">
              {clientLogs.map((entry) => (
                <Spacings.Inline
                  key={entry.id}
                  justifyContent="space-between"
                  alignItems="center"
                >
                  <Spacings.Inline scale="s" alignItems="center">
                    <Stamp
                      tone={toneForStatus(entry.status)}
                      label={entry.status.toUpperCase()}
                    />
                    <Text.Detail>
                      <strong>[{formatTime(entry.startedAt)}]</strong>{" "}
                      {entry.method ? `${entry.method} ${entry.path} · ` : ""}
                      {entry.message}
                      {entry.targetUrl
                        ? ` (${entry.mode}: ${entry.targetUrl})`
                        : ""}
                    </Text.Detail>
                  </Spacings.Inline>
                  {entry.durationMs !== undefined ? (
                    <Text.Detail tone="secondary">
                      {entry.durationMs}ms
                    </Text.Detail>
                  ) : null}
                </Spacings.Inline>
              ))}
            </Spacings.Stack>
          )}
        </Spacings.Stack>
      </Card>
    </Spacings.Stack>
  );
}
