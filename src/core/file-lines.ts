import { normalizeStructureLine, stripComments } from "./normalize";

export type LineInterner = Map<string, number>;

export type LineSequence = {
  ids: number[];
  lines: number[];
  weights: number[];
  values: string[];
};

export type ParsedFile = {
  source: string[];
  exact: LineSequence;
  normalized: LineSequence;
};

const barrierId = -1;
const importStart = /^import\b(?!\s*[.(])/;
const reExport = /^export\s+(?:type\s+)?(?:\*|\{[^}]*\}).*\bfrom\b/;
const ignoreMarker = /(?:\/\/|\/\*)\s*dry-ignore-(file|start|end)\b/;
const ignoreFileSearchLines = 20;
const importEnd = /["'][^"']*["']|;\s*$/;

function intern(interner: LineInterner, value: string): number {
  const existing = interner.get(value);
  if (existing !== undefined) {
    return existing;
  }

  const id = interner.size;
  interner.set(value, id);
  return id;
}

function createSequence(): LineSequence {
  return { ids: [], lines: [], weights: [], values: [] };
}

function append(sequence: LineSequence, id: number, line: number, weight: number, value: string): void {
  sequence.ids.push(id);
  sequence.lines.push(line);
  sequence.weights.push(weight);
  sequence.values.push(value);
}

export function parseFile(
  text: string,
  interner: LineInterner,
  maxLines: number,
): ParsedFile | undefined {
  const source = text.split(/\r?\n/);
  if (source.length > maxLines) {
    return undefined;
  }

  const isIgnored = source
    .slice(0, ignoreFileSearchLines)
    .some((line) => ignoreMarker.exec(line)?.[1] === "file");
  if (isIgnored) {
    return { source, exact: createSequence(), normalized: createSequence() };
  }

  const code = stripComments(text).split(/\r?\n/);
  const exact = createSequence();
  const normalized = createSequence();
  let insideImport = false;
  let insideIgnored = false;

  for (let line = 0; line < source.length; line += 1) {
    const exactValue = source[line]!.trim();
    const codeValue = (code[line] ?? "").trim();

    const marker = ignoreMarker.exec(source[line]!)?.[1];
    if (marker || insideIgnored) {
      insideIgnored = marker ? marker === "start" : insideIgnored;
      append(exact, barrierId, line, 0, "");
      append(normalized, barrierId, line, 0, "");
      continue;
    }

    if (insideImport || importStart.test(codeValue) || reExport.test(codeValue)) {
      insideImport = !importEnd.test(codeValue);
      append(exact, barrierId, line, 0, "");
      append(normalized, barrierId, line, 0, "");
      continue;
    }

    const weight = codeValue.replace(/\s+/g, "").length;

    if (exactValue.length > 0) {
      append(exact, intern(interner, exactValue), line, weight, exactValue);
    }

    if (codeValue.length > 0) {
      const structure = normalizeStructureLine(codeValue);
      append(normalized, intern(interner, structure), line, weight, structure);
    }
  }

  return { source, exact, normalized };
}
