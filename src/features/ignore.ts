import * as vscode from "vscode";

import type { DuplicateOccurrence } from "../core/types";
import { canInsertLineComments } from "./block-analysis";

export async function ignoreBlock(occurrence: DuplicateOccurrence): Promise<void> {
  const document = await vscode.workspace.openTextDocument(occurrence.uri);
  const lines = document.getText().split(/\r?\n/);
  const current = lines.slice(occurrence.startLine, occurrence.endLine + 1).join("\n");

  if (current !== occurrence.text) {
    vscode.window.showWarningMessage("DRY: The source changed since the last scan. Run a scan and try again.");
    return;
  }

  const typescript = await import("typescript");
  const start = document.offsetAt(occurrence.range.start);
  const end = document.offsetAt(occurrence.range.end);
  if (!canInsertLineComments(typescript.default ?? typescript, document.uri.path, document.getText(), [start, end])) {
    vscode.window.showWarningMessage(
      "DRY: This block is inside JSX or a template string. Use Ignore this file instead.",
    );
    return;
  }

  const indent = lines[occurrence.startLine]?.match(/^\s*/)?.[0] ?? "";
  const edit = new vscode.WorkspaceEdit();
  edit.insert(occurrence.uri, occurrence.range.start, `${indent}// dry-ignore-start\n`);
  edit.insert(occurrence.uri, occurrence.range.end, `\n${indent}// dry-ignore-end`);
  await vscode.workspace.applyEdit(edit);
}

export async function ignoreFile(uri: vscode.Uri): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const hasShebang = document.getText().startsWith("#!");
  const edit = new vscode.WorkspaceEdit();
  edit.insert(uri, new vscode.Position(hasShebang ? 1 : 0, 0), "// dry-ignore-file\n");
  await vscode.workspace.applyEdit(edit);
}
