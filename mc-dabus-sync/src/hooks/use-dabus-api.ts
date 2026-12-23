import { useCallback, useMemo, useState } from "react";
import {
  buildApiUrl,
  executeHttpClientRequest,
} from "@commercetools-frontend/application-shell";
import { useApplicationContext } from "@commercetools-frontend/application-shell-connectors";
import { finishApiLog, startApiLog } from "../utils/app-logger";
import type {
  TCategoryOption,
  TConnectionMode,
  TConnectionTestResponse,
  TLogsResponse,
  TOverviewResponse,
  TPublicTenantConfig,
  TSyncAction,
  TSyncEntity,
  TSyncMode,
  TSyncRunRecord,
} from "../types";

export type TBackendConnection = {
  backendUrl: string;
  mode: TConnectionMode;
};

type TAdditionalEnv = {
  dabusBackendUrl?: string;
};

function storageKey(projectKey: string) {
  return `mc-dabus-sync:connection:${projectKey || "default"}`;
}

function readStoredConnection(
  projectKey: string,
  defaultUrl: string
): TBackendConnection {
  const fallbackMode: TConnectionMode =
    /^https:\/\//i.test(defaultUrl) && !defaultUrl.includes("127.0.0.1")
      ? "proxy"
      : "direct";
  if (typeof window === "undefined") {
    return { backendUrl: defaultUrl, mode: fallbackMode };
  }
  try {
    const raw = window.localStorage.getItem(storageKey(projectKey));
    if (!raw) {
      return { backendUrl: defaultUrl, mode: fallbackMode };
    }
    const parsed = JSON.parse(raw) as Partial<TBackendConnection>;
    return {
      backendUrl: (parsed.backendUrl || defaultUrl).replace(/\/+$/, ""),
      mode:
        parsed.mode === "proxy" || parsed.mode === "direct"
          ? parsed.mode
          : fallbackMode,
    };
  } catch {
    return { backendUrl: defaultUrl, mode: fallbackMode };
  }
}

export function useDaBusApi() {
  const projectKey = useApplicationContext((ctx) => ctx.project?.key ?? "");
  const envDefaultUrl = useApplicationContext<string, TAdditionalEnv>((ctx) => {
    const extra = ctx.environment as unknown as TAdditionalEnv;
    return (extra?.dabusBackendUrl || "http://127.0.0.1:4000").replace(
      /\/+$/,
      ""
    );
  });

  const [connection, setConnection] = useState<TBackendConnection>(() =>
    readStoredConnection(projectKey, envDefaultUrl)
  );

  const saveConnection = useCallback(
    (next: TBackendConnection) => {
      const normalized: TBackendConnection = {
        backendUrl: next.backendUrl.replace(/\/+$/, ""),
        mode: next.mode,
      };
      setConnection(normalized);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          storageKey(projectKey),
          JSON.stringify(normalized)
        );
      }
    },
    [projectKey]
  );

  const request = useCallback(
    async <T>(
      path: string,
      method: "GET" | "POST" | "PUT" = "GET",
      body?: unknown,
      connectionOverride?: TBackendConnection
    ): Promise<T> => {
      const effectiveConn = connectionOverride || connection;
      const cleanBase = effectiveConn.backendUrl.replace(/\/+$/, "");
      const targetUrl = `${cleanBase}/api/tenants/${encodeURIComponent(
        projectKey
      )}${path}`;
      const logId = startApiLog({
        method,
        path,
        targetUrl,
        mode: effectiveConn.mode,
      });

      if (effectiveConn.mode === "proxy") {
        try {
          const result = await executeHttpClientRequest<T>(
            async (options: {
              credentials: RequestCredentials;
              headers: Record<string, string>;
            }) => {
              const response = await fetch(buildApiUrl("/proxy/forward-to"), {
                method,
                credentials: options.credentials,
                headers: {
                  ...options.headers,
                  ...(body !== undefined
                    ? { "Content-Type": "application/json" }
                    : {}),
                },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
              });
              const payload = (await response.json().catch(() => null)) as {
                error?: string;
                message?: string;
              } | null;
              if (!response.ok) {
                const errMsg =
                  payload?.error ||
                  payload?.message ||
                  `HTTP ${response.status}`;
                finishApiLog(logId, {
                  status: "error",
                  httpStatus: response.status,
                  message: errMsg,
                });
                throw new Error(errMsg);
              }
              finishApiLog(logId, {
                status: "success",
                httpStatus: response.status,
                message: `HTTP ${response.status} OK`,
              });
              return {
                data: payload as T,
                statusCode: response.status,
                getHeader: (headerName: string) =>
                  response.headers.get(headerName),
              };
            },
            {
              projectKey,
              forwardToConfig: {
                uri: targetUrl,
                version: "v2",
              },
            }
          );
          return result;
        } catch (error) {
          finishApiLog(logId, {
            status: "error",
            message:
              error instanceof Error ? error.message : "Proxy request failed",
          });
          throw error;
        }
      }

      const timeoutMs =
        path.startsWith("/sync") || path.startsWith("/test-connection")
          ? 300_000
          : 25_000;
      const controller =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const timeoutHandle = controller
        ? setTimeout(() => controller.abort(), timeoutMs)
        : null;

      try {
        const response = await fetch(targetUrl, {
          method,
          ...(controller ? { signal: controller.signal } : {}),
          headers:
            body !== undefined
              ? { "Content-Type": "application/json" }
              : undefined,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const payload = (await response.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        if (!response.ok) {
          const errMsg =
            payload?.error || payload?.message || `HTTP ${response.status}`;
          finishApiLog(logId, {
            status: "error",
            httpStatus: response.status,
            message: errMsg,
          });
          throw new Error(errMsg);
        }
        finishApiLog(logId, {
          status: "success",
          httpStatus: response.status,
          message: `HTTP ${response.status} OK`,
        });
        return payload as T;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          const timeoutMsg = `Request timed out after ${Math.round(
            timeoutMs / 1000
          )}s calling ${targetUrl}`;
          finishApiLog(logId, {
            status: "timeout",
            message: timeoutMsg,
          });
          throw new Error(timeoutMsg);
        }
        if (error instanceof TypeError) {
          const netMsg = `Cannot reach DaBus backend at ${cleanBase}. Check that dabus-server is running, or switch to an HTTPS URL with MC Proxy mode.`;
          finishApiLog(logId, {
            status: "error",
            message: `${error.message} — ${netMsg}`,
          });
          throw new Error(netMsg);
        }
        finishApiLog(logId, {
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      } finally {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
      }
    },
    [connection, projectKey]
  );

  return useMemo(
    () => ({
      connection,
      saveConnection,
      getOverview: () => request<TOverviewResponse>("/overview"),
      getCategories: (refresh = false) =>
        request<{ categories: TCategoryOption[] }>(
          refresh ? "/categories?refresh=1" : "/categories"
        ),
      getConfig: () => request<TPublicTenantConfig>("/config"),
      updateConfig: (
        patch: Record<string, unknown>,
        connectionOverride?: TBackendConnection
      ) =>
        request<TPublicTenantConfig>(
          "/config",
          "POST",
          patch,
          connectionOverride
        ),
      testConnection: () =>
        request<TConnectionTestResponse>("/test-connection", "POST", {}),
      triggerSync: (payload: {
        action: TSyncAction;
        mode: TSyncMode;
        entities: TSyncEntity[];
        maxPages: number;
        categoryCodes?: string[];
        includeSubcategories?: boolean;
      }) => request<TSyncRunRecord>("/sync", "POST", payload),
      cancelSync: () =>
        request<{ ok: boolean; cancelled: boolean; message?: string }>(
          "/sync/cancel",
          "POST",
          {}
        ),
      retryRun: (runId: string) =>
        request<TSyncRunRecord>(
          `/sync/retry/${encodeURIComponent(runId)}`,
          "POST",
          {}
        ),
      getLogs: () => request<TLogsResponse>("/logs"),
    }),
    [connection, request, saveConnection]
  );
}
