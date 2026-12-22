const literalPattern = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g;
const numberPattern = /\b\d+(?:\.\d+)?\b/g;
const identifierPattern = /\b[$A-Za-z_][$\w]*\b/g;

export const reservedWords = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

export const minMeaningfulLength = 24;

const regexPrefix = /(?:^|[(,=:[!&|?{;+\-*%~^]|=>|\b(?:return|typeof|case|in|of|delete|void|throw|do|else))$/;

function findRegexEnd(value: string, start: number): number | undefined {
  let insideClass = false;

  for (let cursor = start + 1; cursor < value.length; cursor += 1) {
    const char = value[cursor]!;

    if (char === "\n" || char === "\r") {
      return undefined;
    }

    if (char === "\\") {
      cursor += 1;
    } else if (char === "[") {
      insideClass = true;
    } else if (char === "]") {
      insideClass = false;
    } else if (char === "/" && !insideClass) {
      return cursor;
    }
  }

  return undefined;
}

export function normalizeForExact(block: string): string {
  return block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

export function stripComments(value: string): string {
  let result = "";
  let index = 0;

  while (index < value.length) {
    const char = value[index]!;
    const next = value[index + 1];

    if (char === '"' || char === "'" || char === "`") {
      const quote = char;

      if (quote !== "`") {
        let cursor = index + 1;
        let closed = false;

        while (cursor < value.length && value[cursor] !== "\n" && value[cursor] !== "\r") {
          const inner = value[cursor]!;
          if (inner === "\\") {
            cursor += 2;
            continue;
          }

          if (inner === quote) {
            closed = true;
            break;
          }

          cursor += 1;
        }

        if (!closed) {
          result += char;
          index += 1;
          continue;
        }
      }

      result += char;
      index += 1;

      while (index < value.length) {
        const inner = value[index]!;
        result += inner;

        if (inner === "\\" && index + 1 < value.length) {
          result += value[index + 1];
          index += 2;
          continue;
        }

        index += 1;
        if (inner === quote) {
          break;
        }
      }

      continue;
    }

    if (char === "/" && next === "/") {
      while (index < value.length && value[index] !== "\n") {
        index += 1;
      }
      continue;
    }

    if (char === "/" && next === "*") {
      index += 2;

      while (index < value.length && !(value[index] === "*" && value[index + 1] === "/")) {
        const inner = value[index]!;
        if (inner === "\n" || inner === "\r") {
          result += inner;
        }
        index += 1;
      }

      index += 2;
      result += " ";
      continue;
    }

    if (char === "/" && regexPrefix.test(result.slice(-24).trimEnd())) {
      const end = findRegexEnd(value, index);
      if (end !== undefined) {
        result += value.slice(index, end + 1);
        index = end + 1;
        continue;
      }
    }

    result += char;
    index += 1;
  }

  return result;
}

export function normalizeStructureLine(line: string): string {
  return line
    .replace(identifierPattern, (token) => (reservedWords.has(token) ? token : "__id__"))
    .replace(literalPattern, "__str__")
    .replace(numberPattern, "0")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeForStructure(block: string): string {
  return stripComments(block)
    .split(/\r?\n/)
    .map((line) => normalizeStructureLine(line))
    .filter((line) => line.length > 0)
    .join("\n");
}

export function isMeaningfulBlock(block: string): boolean {
  const cleaned = block.replace(/\s+/g, "");
  if (cleaned.length < minMeaningfulLength) {
    return false;
  }

  return /[A-Za-z0-9_$]/.test(cleaned);
}

export function dedentBlock(block: string): string {
  const lines = block.split(/\r?\n/);

  while (lines.length > 0 && lines[0].trim().length === 0) {
    lines.shift();
  }

  while (lines.length > 0 && lines[lines.length - 1]?.trim().length === 0) {
    lines.pop();
  }

  const indents = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const matched = line.match(/^\s*/);
      return matched ? matched[0].length : 0;
    });

  const minIndent = indents.length === 0 ? 0 : Math.min(...indents);

  return lines.map((line) => line.slice(minIndent)).join("\n");
}

export function indentBlock(block: string, indent: string): string {
  return block
    .split(/\r?\n/)
    .map((line) => (line.length > 0 ? `${indent}${line}` : line))
    .join("\n");
}

export function simpleHash(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(36);
}
