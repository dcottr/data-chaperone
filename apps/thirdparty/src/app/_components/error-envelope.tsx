"use client";

import { type ApiError } from "./lib";

const STAGE_LABEL: Record<ApiError["stage"], string> = {
  token: "Token exchange failed",
  api: "API call failed",
  network: "Could not reach server",
};

/** A Google-style error: code, reason and message, front and center. */
export function ErrorEnvelope({
  error,
  compact = false,
}: {
  error: ApiError;
  compact?: boolean;
}) {
  return (
    <div
      role="alert"
      className={`rounded-md border border-red-200 bg-red-50 text-red-900 ${compact ? "px-2 py-1.5 text-xs" : "px-3 py-2 text-sm"}`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold">{STAGE_LABEL[error.stage]}</span>
        {error.code !== null && (
          <span className="rounded bg-red-600 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
            {error.code}
          </span>
        )}
        {error.reason && (
          <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-[11px] text-red-800">
            {error.reason}
          </span>
        )}
      </div>
      <p className={`mt-1 break-words ${compact ? "" : "font-medium"}`}>
        {error.message}
      </p>
    </div>
  );
}
