import { createHash } from "node:crypto";

import * as vscode from "vscode";

import { isDeclarationPath, scannableGlob } from "./files";
import { parseFile, type LineInterner, type LineSequence, type ParsedFile } from "./file-lines";
import { minMeaningfulLength } from "./normalize";
import type {
  DetectionKind,
  DryConfig,
  DryReport,
  DuplicateCluster,
  DuplicateOccurrence,
  FileDuplicationStat,
} from "./types";

const maxScanBytes = 1_500_000;
const maxScanLines = 8000;
const readBatchSize = 16;
const positionStride = 2 ** 20;
const maxBlockingMs = 12;
const internerSlack = 50_000;

type CachedFile = {
  token: string;
  parsed: ParsedFile | undefined;
};

type ScannedFile = {
  uri: vscode.Uri;
  parsed: ParsedFile;
};

type DraftOccurrence = {
  file: number;
  startLine: number;
  endLine: number;
};

type DraftCluster = {
  id: string;
  key: string;
  kind: DetectionKind;
  occurrences: DraftOccurrence[];
  lineSpan: number;
  scoreImpact: number;
};

type Buckets = Map<string, number | number[]>;

export function createEmptyReport(): DryReport {
  return {
    generatedAt: 0,
    projectScore: 100,
    totalDuplicatedLines: 0,
    clusters: [],
    fileStats: [],
  };
}

function hashKey(value: string): string {
  return createHash("sha1").update(value).digest("hex").slice(0, 16);
}

function createYielder(): () => Promise<void> {
  let sliceStart = Date.now();

  return async () => {
    if (Date.now() - sliceStart < maxBlockingMs) {
      return;
    }

    await new Promise<void>((resolve) => setImmediate(resolve));
    sliceStart = Date.now();
  };
}

function fileOf(position: number): number {
  return Math.floor(position / positionStride);
}

function indexOf(position: number): number {
  return position % positionStride;
}

function windowKey(sequence: LineSequence, start: number, size: number): string | undefined {
  if (start < 0 || start + size > sequence.ids.length) {
    return undefined;
  }

  let weight = 0;
  let key = "";

  for (let index = start; index < start + size; index += 1) {
    const id = sequence.ids[index]!;
    if (id < 0) {
      return undefined;
    }

    weight += sequence.weights[index]!;
    key += `${id},`;
  }

  return weight >= minMeaningfulLength ? key : undefined;
}

function addToBuckets(buckets: Buckets, sequence: LineSequence, file: number, size: number): void {
  for (let start = 0; start + size <= sequence.ids.length; start += 1) {
    const key = windowKey(sequence, start, size);
    if (key === undefined) {
      continue;
    }

    const position = file * positionStride + start;
    const existing = buckets.get(key);

    if (existing === undefined) {
      buckets.set(key, position);
    } else if (typeof existing === "number") {
      buckets.set(key, [existing, position]);
    } else {
      existing.push(position);
    }
  }
}

function sharesLine(sequences: LineSequence[], positions: number[], offset: number): boolean {
  let expected: number | undefined;

  for (const position of positions) {
    const id = sequences[fileOf(position)]!.ids[indexOf(position) + offset];
    if (id === undefined || id < 0 || (expected !== undefined && id !== expected)) {
      return false;
    }

    expected = id;
  }

  return true;
}

function continuesPreviousBucket(
  buckets: Buckets,
  sequences: LineSequence[],
  positions: number[],
  size: number,
): boolean {
  if (!sharesLine(sequences, positions, -1)) {
    return false;
  }

  let previousKey: string | undefined;

  for (const position of positions) {
    const key = windowKey(sequences[fileOf(position)]!, indexOf(position) - 1, size);
    if (key === undefined || (previousKey !== undefined && key !== previousKey)) {
      return false;
    }

    previousKey = key;
  }

  const previous = previousKey === undefined ? undefined : buckets.get(previousKey);
  return Array.isArray(previous) && previous.length === positions.length;
}

function collectOccurrences(
  sequences: LineSequence[],
  positions: number[],
  offset: number,
  length: number,
): DraftOccurrence[] {
  const occurrences: DraftOccurrence[] = [];

  for (const position of positions) {
    const file = fileOf(position);
    const start = indexOf(position) + offset;
    const { lines } = sequences[file]!;
    const startLine = lines[start]!;
    const endLine = lines[start + length - 1]!;
    const last = occurrences[occurrences.length - 1];

    if (last && last.file === file && startLine <= last.endLine) {
      continue;
    }

    occurrences.push({ file, startLine, endLine });
  }

  return occurrences;
}

function buildClusters(
  kind: DetectionKind,
  sequences: LineSequence[],
  positions: number[],
  config: DryConfig,
): DraftCluster[] {
  let left = 0;
  while (sharesLine(sequences, positions, left - 1)) {
    left -= 1;
  }

  let right = config.minLines;
  while (sharesLine(sequences, positions, right)) {
    right += 1;
  }

  const clusters: DraftCluster[] = [];
  const reference = sequences[fileOf(positions[0]!)]!;
  const referenceStart = indexOf(positions[0]!);

  for (let offset = left; right - offset >= config.minLines; offset += config.maxLines) {
    const length = Math.min(config.maxLines, right - offset);
    const key = windowKey(reference, referenceStart + offset, length);
    if (key === undefined) {
      continue;
    }

    const occurrences = collectOccurrences(sequences, positions, offset, length);
    if (occurrences.length < 2) {
      continue;
    }

    const content = reference.values
      .slice(referenceStart + offset, referenceStart + offset + length)
      .join("\n");
    const multiplier = kind === "exact" ? 1.2 : 1;

    clusters.push({
      id: `${kind}:${hashKey(content)}`,
      key: content,
      kind,
      occurrences,
      lineSpan: length,
      scoreImpact: Math.round(length * (occurrences.length - 1) * multiplier),
    });
  }

  return clusters;
}

function clusterContains(outer: DraftCluster, inner: DraftCluster, minLines: number): boolean {
  if (inner.kind === "exact" && outer.kind === "normalized") {
    return false;
  }

  if (inner.occurrences.length > outer.occurrences.length) {
    return false;
  }

  const repeatsExactMatch =
    inner.kind === "normalized" &&
    outer.kind === "exact" &&
    inner.lineSpan - outer.lineSpan < minLines;

  return inner.occurrences.every((innerOccurrence) =>
    outer.occurrences.some((outerOccurrence) => {
      if (outerOccurrence.file !== innerOccurrence.file) {
        return false;
      }

      return repeatsExactMatch
        ? innerOccurrence.startLine <= outerOccurrence.endLine &&
            outerOccurrence.startLine <= innerOccurrence.endLine
        : innerOccurrence.startLine >= outerOccurrence.startLine &&
            innerOccurrence.endLine <= outerOccurrence.endLine;
    }),
  );
}

async function dropNestedClusters(
  clusters: Iterable<DraftCluster>,
  minLines: number,
  yieldIfNeeded: () => Promise<void>,
): Promise<DraftCluster[]> {
  const ordered = [...clusters].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "exact" ? -1 : 1;
    }

    return b.lineSpan - a.lineSpan || b.scoreImpact - a.scoreImpact;
  });

  const kept: DraftCluster[] = [];
  const keptByFile = new Map<number, DraftCluster[]>();

  for (const cluster of ordered) {
    await yieldIfNeeded();

    const neighbours = keptByFile.get(cluster.occurrences[0]!.file) ?? [];
    if (neighbours.some((existing) => clusterContains(existing, cluster, minLines))) {
      continue;
    }

    kept.push(cluster);

    for (const file of new Set(cluster.occurrences.map((occurrence) => occurrence.file))) {
      const bucket = keptByFile.get(file);
      if (bucket) {
        bucket.push(cluster);
      } else {
        keptByFile.set(file, [cluster]);
      }
    }
  }

  return kept;
}

function computeProjectScore(duplicatedLines: number, totalLines: number): number {
  if (duplicatedLines === 0 || totalLines === 0) {
    return 100;
  }

  const score = Math.round(100 * (1 - duplicatedLines / totalLines));
  return Math.min(99, Math.max(0, score));
}

function computeFileStats(clusters: DraftCluster[], files: ScannedFile[]): FileDuplicationStat[] {
  const linesByFile = new Map<number, Set<number>>();
  const clusterCountByFile = new Map<number, number>();

  for (const cluster of clusters) {
    const seen = new Set<number>();

    for (const { file, startLine, endLine } of cluster.occurrences) {
      const lines = linesByFile.get(file) ?? new Set<number>();
      linesByFile.set(file, lines);
      for (let line = startLine; line <= endLine; line += 1) {
        lines.add(line);
      }

      if (!seen.has(file)) {
        seen.add(file);
        clusterCountByFile.set(file, (clusterCountByFile.get(file) ?? 0) + 1);
      }
    }
  }

  return [...linesByFile]
    .map(([file, lines]) => ({
      uri: files[file]!.uri,
      duplicatedLines: lines.size,
      clusterCount: clusterCountByFile.get(file) ?? 0,
    }))
    .sort((a, b) => b.duplicatedLines - a.duplicatedLines);
}

function toOccurrence(draft: DraftOccurrence, files: ScannedFile[]): DuplicateOccurrence {
  const { uri, parsed } = files[draft.file]!;
  const lines = parsed.source.slice(draft.startLine, draft.endLine + 1);

  return {
    uri,
    range: new vscode.Range(draft.startLine, 0, draft.endLine, lines[lines.length - 1]?.length ?? 0),
    startLine: draft.startLine,
    endLine: draft.endLine,
    text: lines.join("\n"),
  };
}

export class DuplicateScanner {
  private report: DryReport = createEmptyReport();
  private readonly cache = new Map<string, CachedFile>();
  private interner: LineInterner = new Map();
  private internerBaseline = 0;
  private hasChanges = true;
  private lastConfigKey = "";

  constructor(private readonly getConfig: () => DryConfig) {}

  getClusterById(clusterId: string): DuplicateCluster | undefined {
    return this.report.clusters.find((cluster) => cluster.id === clusterId);
  }

  findClusterAt(
    uri: vscode.Uri,
    range: vscode.Range,
    kind?: DetectionKind,
  ): { cluster: DuplicateCluster; occurrence: DuplicateOccurrence } | undefined {
    const uriKey = uri.toString();

    for (const cluster of this.report.clusters) {
      if (kind && cluster.kind !== kind) {
        continue;
      }

      for (const occurrence of cluster.occurrences) {
        if (occurrence.uri.toString() === uriKey && occurrence.range.intersection(range)) {
          return { cluster, occurrence };
        }
      }
    }

    return undefined;
  }

  async scanWorkspace(): Promise<DryReport> {
    const config = this.getConfig();
    const yieldIfNeeded = createYielder();
    const files = await this.loadFiles(config, yieldIfNeeded);
    const configKey = JSON.stringify(config);

    if (!this.hasChanges && configKey === this.lastConfigKey) {
      return this.report;
    }

    this.hasChanges = false;
    this.lastConfigKey = "";
    const drafts = new Map<string, DraftCluster>();

    await this.detect("exact", files, config, drafts, yieldIfNeeded);
    if (config.enableNormalizedDetection) {
      await this.detect("normalized", files, config, drafts, yieldIfNeeded);
    }

    const clusters = (await dropNestedClusters(drafts.values(), config.minLines, yieldIfNeeded)).sort(
      (a, b) => b.scoreImpact - a.scoreImpact,
    );
    const fileStats = computeFileStats(clusters, files);
    const totalDuplicatedLines = fileStats.reduce((sum, file) => sum + file.duplicatedLines, 0);
    const totalLines = files.reduce((sum, file) => sum + file.parsed.source.length, 0);

    this.report = {
      generatedAt: Date.now(),
      projectScore: computeProjectScore(totalDuplicatedLines, totalLines),
      totalDuplicatedLines,
      clusters: clusters.map((cluster) => ({
        ...cluster,
        occurrences: cluster.occurrences.map((occurrence) => toOccurrence(occurrence, files)),
      })),
      fileStats,
    };
    this.lastConfigKey = configKey;

    return this.report;
  }

  dispose(): void {
    this.cache.clear();
    this.interner.clear();
  }

  private async detect(
    kind: DetectionKind,
    files: ScannedFile[],
    config: DryConfig,
    drafts: Map<string, DraftCluster>,
    yieldIfNeeded: () => Promise<void>,
  ): Promise<void> {
    const sequences = files.map((file) => file.parsed[kind]);
    const buckets: Buckets = new Map();

    for (let file = 0; file < sequences.length; file += 1) {
      await yieldIfNeeded();
      addToBuckets(buckets, sequences[file]!, file, config.minLines);
    }

    for (const positions of buckets.values()) {
      if (typeof positions === "number") {
        continue;
      }

      await yieldIfNeeded();

      if (continuesPreviousBucket(buckets, sequences, positions, config.minLines)) {
        continue;
      }

      for (const cluster of buildClusters(kind, sequences, positions, config)) {
        const existing = drafts.get(cluster.id);
        if (!existing || existing.occurrences.length < cluster.occurrences.length) {
          drafts.set(cluster.id, cluster);
        }
      }
    }
  }

  private async loadFiles(
    config: DryConfig,
    yieldIfNeeded: () => Promise<void>,
  ): Promise<ScannedFile[]> {
    const found = await vscode.workspace.findFiles(scannableGlob, config.excludeGlob);
    const uris = [
      ...new Map(
        found.filter((uri) => !isDeclarationPath(uri.path)).map((uri) => [uri.toString(), uri]),
      ).values(),
    ];
    const openDocuments = new Map(
      (vscode.workspace.textDocuments ?? []).map((document) => [document.uri.toString(), document]),
    );

    this.resetInternerIfBloated();

    const files: ScannedFile[] = [];
    const liveKeys = new Set<string>();

    for (let index = 0; index < uris.length; index += readBatchSize) {
      const batch = uris.slice(index, index + readBatchSize);
      const parsedBatch = await Promise.all(
        batch.map((uri) => this.loadFile(uri, openDocuments.get(uri.toString()))),
      );

      for (let item = 0; item < batch.length; item += 1) {
        const uri = batch[item]!;
        const parsed = parsedBatch[item];
        liveKeys.add(uri.toString());
        if (parsed) {
          files.push({ uri, parsed });
        }
      }

      await yieldIfNeeded();
    }

    for (const key of this.cache.keys()) {
      if (!liveKeys.has(key)) {
        this.forget(key);
      }
    }

    this.internerBaseline ||= this.interner.size;
    return files;
  }

  private async loadFile(
    uri: vscode.Uri,
    openDocument: vscode.TextDocument | undefined,
  ): Promise<ParsedFile | undefined> {
    const key = uri.toString();

    if (openDocument) {
      const token = `open:${openDocument.version}`;
      const cached = this.cache.get(key);
      if (cached?.token === token) {
        return cached.parsed;
      }

      return this.store(key, token, openDocument.getText());
    }

    try {
      const stat = await vscode.workspace.fs.stat(uri);
      const token = `disk:${stat.mtime}:${stat.size}`;
      const cached = this.cache.get(key);
      if (cached?.token === token) {
        return cached.parsed;
      }

      if (stat.size > maxScanBytes) {
        return this.store(key, token, undefined);
      }

      const data = await vscode.workspace.fs.readFile(uri);
      return this.store(key, token, new TextDecoder().decode(data));
    } catch {
      this.forget(key);
      return undefined;
    }
  }

  private store(key: string, token: string, text: string | undefined): ParsedFile | undefined {
    const parsed =
      text === undefined || text.length > maxScanBytes
        ? undefined
        : parseFile(text, this.interner, maxScanLines);
    this.cache.set(key, { token, parsed });
    this.hasChanges = true;
    return parsed;
  }

  private forget(key: string): void {
    if (this.cache.delete(key)) {
      this.hasChanges = true;
    }
  }

  private resetInternerIfBloated(): void {
    if (this.interner.size <= this.internerBaseline * 2 + internerSlack) {
      return;
    }

    if (this.internerBaseline === 0) {
      return;
    }

    this.cache.clear();
    this.interner = new Map();
    this.internerBaseline = 0;
  }
}
