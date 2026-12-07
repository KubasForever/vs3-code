import * as vscode from "vscode";

import type { ThreadDisplayStatus } from "../../state/OrchestrationProjection.ts";
import type { EnvironmentConnectionStatus } from "../../state/ViewStateStore.ts";

export function iconForEnvironmentStatus(status: EnvironmentConnectionStatus): vscode.ThemeIcon {
  switch (status) {
    case "ready":
      return new vscode.ThemeIcon("vm-active", new vscode.ThemeColor("testing.iconPassed"));
    case "connecting":
    case "authenticated":
    case "reconnecting":
      return new vscode.ThemeIcon("sync~spin");
    case "error":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
    case "disconnected":
      return new vscode.ThemeIcon("vm-outline");
  }
}

export function iconForThreadStatus(status: ThreadDisplayStatus): vscode.ThemeIcon {
  switch (status) {
    case "running":
      return new vscode.ThemeIcon("sync~spin", new vscode.ThemeColor("charts.blue"));
    case "awaiting_approval":
      return new vscode.ThemeIcon("bell-dot", new vscode.ThemeColor("charts.yellow"));
    case "completed":
      return new vscode.ThemeIcon("pass", new vscode.ThemeColor("testing.iconPassed"));
    case "failed":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
    case "cancelled":
      return new vscode.ThemeIcon("circle-slash");
    case "stale":
      return new vscode.ThemeIcon("debug-disconnect");
    case "idle":
      return new vscode.ThemeIcon("comment-discussion");
  }
}

export function labelForThreadStatus(status: ThreadDisplayStatus): string {
  switch (status) {
    case "running":
      return "Running";
    case "awaiting_approval":
      return "Awaiting approval";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    case "stale":
      return "Disconnected / Stale";
    case "idle":
      return "Idle";
  }
}

export function iconForCheckpointStatus(
  status: "ready" | "missing" | "error" | "stale",
): vscode.ThemeIcon {
  switch (status) {
    case "ready":
      return new vscode.ThemeIcon("history", new vscode.ThemeColor("testing.iconPassed"));
    case "stale":
      return new vscode.ThemeIcon("history", new vscode.ThemeColor("charts.yellow"));
    case "error":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
    case "missing":
      return new vscode.ThemeIcon("question");
  }
}
