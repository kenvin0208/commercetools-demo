import { useEffect, useState } from "react";

export type TClientLogEntry = {
  id: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  type: "api" | "error" | "info";
  method?: string;
  path?: string;
  targetUrl?: string;
  mode?: string;
  status: "pending" | "success" | "error" | "timeout";
  httpStatus?: number;
  message: string;
};

const STORAGE_KEY = "mc-dabus-sync:client-logs";
const MAX_LOGS = 80;
const listeners = new Set<() => void>();
let globalListenersInstalled = false;

function readInitialLogs(): TClientLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TClientLogEntry[]) : [];
  } catch {
    return [];
  }
}

let logBuffer: TClientLogEntry[] = readInitialLogs();

function persistAndNotify() {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(logBuffer.slice(0, MAX_LOGS))
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  for (const listener of listeners) {
    listener();
  }
}

function makeId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export function startApiLog(input: {
  method: string;
  path: string;
  targetUrl: string;
  mode: string;
}): string {
  const id = makeId();
  const entry: TClientLogEntry = {
    id,
    startedAt: new Date().toISOString(),
    type: "api",
    method: input.method,
    path: input.path,
    targetUrl: input.targetUrl,
    mode: input.mode,
    status: "pending",
    message: `${input.method} ${input.path} (in progress...)`,
  };
  logBuffer = [entry, ...logBuffer].slice(0, MAX_LOGS);
  persistAndNotify();
  return id;
}

export function finishApiLog(
  id: string,
  result: {
    status: "success" | "error" | "timeout";
    httpStatus?: number;
    message: string;
  }
) {
  const now = new Date().toISOString();
  logBuffer = logBuffer.map((entry) => {
    if (entry.id !== id) return entry;
    const startMs = Date.parse(entry.startedAt);
    const durationMs = Number.isFinite(startMs)
      ? Math.max(0, Date.now() - startMs)
      : undefined;
    return {
      ...entry,
      finishedAt: now,
      durationMs,
      status: result.status,
      ...(result.httpStatus !== undefined
        ? { httpStatus: result.httpStatus }
        : {}),
      message: result.message,
    };
  });
  persistAndNotify();
}

export function recordClientLog(input: {
  type: "api" | "error" | "info";
  status: "pending" | "success" | "error" | "timeout";
  message: string;
  path?: string;
  targetUrl?: string;
}) {
  const now = new Date().toISOString();
  const entry: TClientLogEntry = {
    id: makeId(),
    startedAt: now,
    finishedAt: now,
    type: input.type,
    status: input.status,
    path: input.path,
    targetUrl: input.targetUrl,
    message: input.message,
  };
  logBuffer = [entry, ...logBuffer].slice(0, MAX_LOGS);
  persistAndNotify();
}

export function clearClientLogs() {
  logBuffer = [];
  persistAndNotify();
}

export function installGlobalAppErrorListeners() {
  if (typeof window === "undefined" || globalListenersInstalled) return;
  globalListenersInstalled = true;

  window.addEventListener("error", (event) => {
    recordClientLog({
      type: "error",
      status: "error",
      message: `JS Error: ${event.message || "Unknown runtime error"}${
        event.filename ? ` (${event.filename}:${event.lineno})` : ""
      }`,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason =
      event.reason instanceof Error
        ? event.reason.message
        : String(event.reason || "Unhandled promise rejection");
    recordClientLog({
      type: "error",
      status: "error",
      message: `Unhandled Promise Rejection: ${reason}`,
    });
  });
}

export function useClientLogs(): TClientLogEntry[] {
  const [logs, setLogs] = useState<TClientLogEntry[]>(() => logBuffer);

  useEffect(() => {
    const onChange = () => setLogs([...logBuffer]);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  return logs;
}
