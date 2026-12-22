import * as vscode from "vscode";

import type { DryConfig } from "./types";

const defaultExcludeGlob = "{**/node_modules/**,**/.git/**,**/dist/**,**/build/**,**/out/**,**/.next/**,**/coverage/**,**/*.min.js}";
const minSupportedLines = 3;
const maxSupportedLines = 60;

export const defaultDryConfig: DryConfig = {
  minLines: 4,
  maxLines: 12,
  enableNormalizedDetection: true,
  excludeGlob: defaultExcludeGlob,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function toFiniteInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

export function normalizeDryConfig(input: Partial<DryConfig>): DryConfig {
  const minLines = clamp(
    toFiniteInt(input.minLines, defaultDryConfig.minLines),
    minSupportedLines,
    20,
  );
  const maxLines = clamp(
    toFiniteInt(input.maxLines, defaultDryConfig.maxLines),
    minLines,
    maxSupportedLines,
  );

  return {
    minLines,
    maxLines,
    enableNormalizedDetection:
      typeof input.enableNormalizedDetection === "boolean"
        ? input.enableNormalizedDetection
        : defaultDryConfig.enableNormalizedDetection,
    excludeGlob:
      typeof input.excludeGlob === "string" && input.excludeGlob.trim().length > 0
        ? input.excludeGlob.trim()
        : defaultDryConfig.excludeGlob,
  };
}

export function getDryConfig(): DryConfig {
  const cfg = vscode.workspace.getConfiguration("dry");
  return normalizeDryConfig({
    minLines: cfg.get<number>("minLines", defaultDryConfig.minLines),
    maxLines: cfg.get<number>("maxLines", defaultDryConfig.maxLines),
    enableNormalizedDetection: cfg.get<boolean>(
      "enableNormalizedDetection",
      defaultDryConfig.enableNormalizedDetection,
    ),
    excludeGlob: cfg.get<string>("excludeGlob", defaultDryConfig.excludeGlob),
  });
}

export async function updateDryConfig(
  nextConfig: DryConfig,
  target: vscode.ConfigurationTarget = vscode.ConfigurationTarget.Workspace,
): Promise<void> {
  const cfg = vscode.workspace.getConfiguration("dry");
  const normalized = normalizeDryConfig(nextConfig);
  const hasWorkspace = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
  const effectiveTarget =
    target === vscode.ConfigurationTarget.Workspace && !hasWorkspace
      ? vscode.ConfigurationTarget.Global
      : target;

  for (const key of Object.keys(normalized) as (keyof DryConfig)[]) {
    if (cfg.get(key) !== normalized[key]) {
      await cfg.update(key, normalized[key], effectiveTarget);
    }
  }
}

export type ScanTrigger = "onEdit" | "onSave" | "manual";

export function getScanTrigger(): ScanTrigger {
  const value = vscode.workspace.getConfiguration("dry").get<string>("scanTrigger");
  return value === "onSave" || value === "manual" ? value : "onEdit";
}
