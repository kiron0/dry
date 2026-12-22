import type ts from "typescript";

import { stripComments } from "../core/normalize";

type TypeScript = typeof ts;

export type BlockPlan = {
  parameters: string[];
  returnsValue: boolean;
  usesModuleNames: string[];
  usesJsx: boolean;
  usesImportMeta: boolean;
};

export type BlockResult = { ok: true; plan: BlockPlan } | { ok: false; reason: string };

export type SourceAnalyzer = {
  hasSyntaxErrors: boolean;
  isModule: boolean;
  importOffset: number;
  narrow: (start: number, end: number) => { start: number; end: number } | undefined;
  analyze: (start: number, end: number) => BlockResult;
};

class Refusal extends Error {}

function scriptKindFor(typescript: TypeScript, fileName: string): ts.ScriptKind {
  if (/\.tsx$/i.test(fileName)) return typescript.ScriptKind.TSX;
  if (/\.[cm]?ts$/i.test(fileName)) return typescript.ScriptKind.TS;
  return typescript.ScriptKind.JSX;
}

function createChecker(
  typescript: TypeScript,
  fileName: string,
  text: string,
): { sourceFile: ts.SourceFile; checker: ts.TypeChecker; hasSyntaxErrors: boolean } {
  const sourceFile = typescript.createSourceFile(
    fileName,
    text,
    typescript.ScriptTarget.Latest,
    true,
    scriptKindFor(typescript, fileName),
  );
  const host: ts.CompilerHost = {
    fileExists: (name) => name === fileName,
    readFile: (name) => (name === fileName ? text : undefined),
    getSourceFile: (name) => (name === fileName ? sourceFile : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    writeFile: () => undefined,
  };
  const program = typescript.createProgram({
    rootNames: [fileName],
    options: {
      allowJs: true,
      noLib: true,
      noResolve: true,
      types: [],
      target: typescript.ScriptTarget.Latest,
      jsx: typescript.JsxEmit.Preserve,
    },
    host,
  });

  return {
    sourceFile,
    checker: program.getTypeChecker(),
    hasSyntaxErrors: program.getSyntacticDiagnostics(sourceFile).length > 0,
  };
}

function findImportOffset(typescript: TypeScript, sourceFile: ts.SourceFile): number {
  let end = typescript.getShebang(sourceFile.text)?.length ?? 0;
  let insidePrologue = true;

  for (const statement of sourceFile.statements) {
    const isDirective =
      insidePrologue &&
      typescript.isExpressionStatement(statement) &&
      typescript.isStringLiteral(statement.expression);

    if (isDirective || typescript.isImportDeclaration(statement)) {
      end = statement.end;
    } else {
      insidePrologue = false;
    }
  }

  if (end === 0) {
    return 0;
  }

  const newline = sourceFile.text.indexOf("\n", end);
  const lineEnd = newline === -1 ? sourceFile.text.length : newline;
  return sourceFile.text[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;
}

function isBlank(text: string): boolean {
  return /^[\s;]*$/.test(stripComments(text));
}

type StatementRange = { statements: ts.Statement[]; start: number; end: number };

function findStatements(
  typescript: TypeScript,
  sourceFile: ts.SourceFile,
  start: number,
  end: number,
): StatementRange | undefined {
  const { text } = sourceFile;
  let best: StatementRange | undefined;

  const ownsItsLines = (statement: ts.Statement): boolean => {
    const from = statement.getStart(sourceFile);
    const lineStart = text.lastIndexOf("\n", from - 1) + 1;
    const newline = text.indexOf("\n", statement.end);
    const lineEnd = newline === -1 ? text.length : newline;
    return isBlank(text.slice(lineStart, from)) && isBlank(text.slice(statement.end, lineEnd));
  };

  const visit = (node: ts.Node): void => {
    if (node.end < start || node.getFullStart() > end) {
      return;
    }

    if (
      typescript.isSourceFile(node) ||
      typescript.isBlock(node) ||
      typescript.isModuleBlock(node) ||
      typescript.isCaseOrDefaultClause(node)
    ) {
      const inside = node.statements.filter(
        (statement) => statement.getStart(sourceFile) >= start && statement.end <= end,
      );
      const first = inside[0];
      const last = inside[inside.length - 1];

      if (first && last && ownsItsLines(first) && ownsItsLines(last)) {
        const candidate = { statements: inside, start: first.getStart(sourceFile), end: last.end };
        if (!best || candidate.end - candidate.start > best.end - best.start) {
          best = candidate;
        }
      }
    }

    typescript.forEachChild(node, visit);
  };

  visit(sourceFile);
  return best;
}

function isMemberName(typescript: TypeScript, node: ts.Identifier): boolean {
  const { parent } = node;

  if (typescript.isPropertyAccessExpression(parent)) return parent.name === node;
  if (typescript.isQualifiedName(parent)) return parent.right === node;
  if (typescript.isBindingElement(parent)) return parent.propertyName === node;
  if (typescript.isImportSpecifier(parent) || typescript.isExportSpecifier(parent)) {
    return parent.propertyName !== undefined && parent.name === node;
  }

  return (
    (typescript.isPropertyAssignment(parent) ||
      typescript.isPropertyDeclaration(parent) ||
      typescript.isPropertySignature(parent) ||
      typescript.isMethodDeclaration(parent) ||
      typescript.isMethodSignature(parent) ||
      typescript.isGetAccessorDeclaration(parent) ||
      typescript.isSetAccessorDeclaration(parent) ||
      typescript.isEnumMember(parent) ||
      typescript.isJsxAttribute(parent)) &&
    parent.name === node
  );
}

function isWritten(typescript: TypeScript, identifier: ts.Identifier): boolean {
  let node: ts.Node = identifier;

  while (node.parent) {
    const { parent } = node;

    if (typescript.isBinaryExpression(parent)) {
      const operator = parent.operatorToken.kind;
      return (
        parent.left === node &&
        operator >= typescript.SyntaxKind.FirstAssignment &&
        operator <= typescript.SyntaxKind.LastAssignment
      );
    }

    if (typescript.isPrefixUnaryExpression(parent) || typescript.isPostfixUnaryExpression(parent)) {
      return (
        parent.operator === typescript.SyntaxKind.PlusPlusToken ||
        parent.operator === typescript.SyntaxKind.MinusMinusToken
      );
    }

    if (typescript.isForInStatement(parent) || typescript.isForOfStatement(parent)) {
      return parent.initializer === node;
    }

    const isPattern =
      typescript.isParenthesizedExpression(parent) ||
      typescript.isNonNullExpression(parent) ||
      typescript.isAsExpression(parent) ||
      typescript.isArrayLiteralExpression(parent) ||
      typescript.isObjectLiteralExpression(parent) ||
      typescript.isSpreadElement(parent) ||
      typescript.isSpreadAssignment(parent) ||
      typescript.isShorthandPropertyAssignment(parent) ||
      (typescript.isPropertyAssignment(parent) && parent.initializer === node);

    if (!isPattern) {
      return false;
    }

    node = parent;
  }

  return false;
}

function isModuleLevel(typescript: TypeScript, declaration: ts.Declaration): boolean {
  if (typescript.isFunctionExpression(declaration) || typescript.isClassExpression(declaration)) {
    return false;
  }

  for (let node: ts.Node | undefined = declaration.parent; node; node = node.parent) {
    if (typescript.isSourceFile(node)) {
      return true;
    }

    if (
      typescript.isFunctionLike(node) ||
      typescript.isClassLike(node) ||
      typescript.isBlock(node) ||
      typescript.isModuleBlock(node) ||
      typescript.isCaseBlock(node) ||
      typescript.isCatchClause(node) ||
      typescript.isIterationStatement(node, false) ||
      typescript.isTypeAliasDeclaration(node) ||
      typescript.isInterfaceDeclaration(node)
    ) {
      return false;
    }
  }

  return false;
}

export function createSourceAnalyzer(
  typescript: TypeScript,
  filePath: string,
  text: string,
): SourceAnalyzer {
  const extension = /\.(?:tsx?|jsx?|[cm]ts|[cm]js)$/i.exec(filePath)?.[0].toLowerCase() ?? ".ts";
  const { sourceFile, checker, hasSyntaxErrors } = createChecker(typescript, `/source${extension}`, text);

  const symbolOf = (node: ts.Identifier): ts.Symbol | undefined => {
    if (isMemberName(typescript, node)) {
      return undefined;
    }

    if (typescript.isShorthandPropertyAssignment(node.parent)) {
      return checker.getShorthandAssignmentValueSymbol(node.parent);
    }

    if (typescript.isExportSpecifier(node.parent)) {
      return checker.getExportSpecifierLocalTargetSymbol(node.parent);
    }

    return checker.getSymbolAtLocation(node);
  };

  const forEachIdentifier = (root: ts.Node, visit: (node: ts.Identifier) => void): void => {
    const walk = (node: ts.Node): void => {
      if (typescript.isIdentifier(node)) {
        visit(node);
      }
      typescript.forEachChild(node, walk);
    };
    walk(root);
  };

  const hasAncestor = (
    node: ts.Node,
    statements: ReadonlySet<ts.Node>,
    matches: (ancestor: ts.Node) => boolean,
  ): boolean => {
    for (let current: ts.Node = node; current; current = current.parent) {
      if (current !== node && matches(current)) {
        return true;
      }
      if (statements.has(current)) {
        return false;
      }
    }
    return false;
  };

  const inspect = (statements: ts.Statement[]): Omit<BlockPlan, "parameters" | "usesModuleNames"> & {
    hasClosure: boolean;
  } => {
    const roots = new Set<ts.Node>(statements);
    let returnsValue = false;
    let usesJsx = false;
    let usesImportMeta = false;
    let hasClosure = false;

    const isOwnThisScope = (node: ts.Node): boolean =>
      (typescript.isFunctionLike(node) && !typescript.isArrowFunction(node)) ||
      typescript.isClassLike(node);

    const visit = (node: ts.Node): void => {
      if (typescript.isFunctionLike(node) || typescript.isClassLike(node)) {
        hasClosure = true;
      }

      const insideFunction = (): boolean => hasAncestor(node, roots, typescript.isFunctionLike);

      if (typescript.isReturnStatement(node) && !insideFunction()) {
        returnsValue = true;
      }

      const isAwait =
        typescript.isAwaitExpression(node) ||
        (typescript.isForOfStatement(node) && node.awaitModifier !== undefined);
      if (isAwait && !insideFunction()) {
        throw new Refusal("it uses await");
      }

      if (typescript.isYieldExpression(node) && !insideFunction()) {
        throw new Refusal("it uses yield");
      }

      const isThisReference =
        node.kind === typescript.SyntaxKind.ThisKeyword ||
        node.kind === typescript.SyntaxKind.ThisType ||
        node.kind === typescript.SyntaxKind.SuperKeyword ||
        (typescript.isIdentifier(node) &&
          node.text === "arguments" &&
          !isMemberName(typescript, node)) ||
        (typescript.isMetaProperty(node) &&
          node.keywordToken === typescript.SyntaxKind.NewKeyword);
      if (isThisReference && !hasAncestor(node, roots, isOwnThisScope)) {
        throw new Refusal("it depends on this, super, or arguments");
      }

      if (
        typescript.isMetaProperty(node) &&
        node.keywordToken === typescript.SyntaxKind.ImportKeyword
      ) {
        usesImportMeta = true;
      }

      if (typescript.isBreakOrContinueStatement(node)) {
        const { label } = node;
        const hasTarget = hasAncestor(node, roots, (ancestor) =>
          label
            ? typescript.isLabeledStatement(ancestor) && ancestor.label.text === label.text
            : typescript.isIterationStatement(ancestor, false) ||
              (typescript.isBreakStatement(node) && typescript.isSwitchStatement(ancestor)),
        );
        if (!hasTarget) {
          throw new Refusal("it breaks out of a surrounding loop");
        }
      }

      const isTemplate =
        typescript.isTemplateExpression(node) || typescript.isNoSubstitutionTemplateLiteral(node);
      if (isTemplate && node.getText(sourceFile).includes("\n")) {
        throw new Refusal("it contains a multi-line template string");
      }

      if (
        typescript.isJsxElement(node) ||
        typescript.isJsxSelfClosingElement(node) ||
        typescript.isJsxFragment(node)
      ) {
        usesJsx = true;
      }

      typescript.forEachChild(node, visit);
    };

    for (const statement of statements) {
      const isExported =
        typescript.canHaveModifiers(statement) &&
        typescript.getModifiers(statement)?.some(
          (modifier) =>
            modifier.kind === typescript.SyntaxKind.ExportKeyword ||
            modifier.kind === typescript.SyntaxKind.DeclareKeyword,
        );
      const isDirective =
        typescript.isExpressionStatement(statement) &&
        typescript.isStringLiteral(statement.expression);

      if (
        isExported ||
        isDirective ||
        typescript.isImportDeclaration(statement) ||
        typescript.isImportEqualsDeclaration(statement) ||
        typescript.isExportDeclaration(statement) ||
        typescript.isExportAssignment(statement) ||
        typescript.isModuleDeclaration(statement)
      ) {
        throw new Refusal("it contains imports, exports, or directives");
      }

      visit(statement);
    }

    const last = statements[statements.length - 1]!;
    if (returnsValue && !typescript.isReturnStatement(last) && !typescript.isThrowStatement(last)) {
      throw new Refusal("it only returns on some paths");
    }

    return { returnsValue, usesJsx, usesImportMeta, hasClosure };
  };

  const analyzeOrThrow = (start: number, end: number): BlockPlan => {
    const match = findStatements(typescript, sourceFile, start, end);
    if (!match) {
      throw new Refusal("it contains no complete statements");
    }

    const { statements } = match;
    const { hasClosure, ...flags } = inspect(statements);
    const parameters = new Set<string>();
    const moduleNames = new Set<string>();
    const localSymbols = new Set<ts.Symbol>();
    const ownNames = new Set<string>();

    const isInside = (node: ts.Node): boolean => node.getStart(sourceFile) >= start && node.end <= end;

    for (const statement of statements) {
      forEachIdentifier(statement, (node) => {
        const symbol = symbolOf(node);
        const declarations = symbol?.declarations ?? [];
        if (!symbol || declarations.length === 0) {
          return;
        }

        const insideCount = declarations.filter(isInside).length;
        if (insideCount === declarations.length) {
          ownNames.add(node.text);
          return;
        }

        if (insideCount > 0) {
          throw new Refusal(`it redeclares ${node.text}`);
        }

        if (declarations.every((declaration) => isModuleLevel(typescript, declaration))) {
          moduleNames.add(node.text);
          return;
        }

        if (!(symbol.flags & typescript.SymbolFlags.Value)) {
          throw new Refusal(`it uses the local type ${node.text}`);
        }

        if (isWritten(typescript, node)) {
          throw new Refusal(`it changes the outer variable ${node.text}`);
        }

        if (declarations.some((declaration) => declaration.getStart(sourceFile) > start)) {
          throw new Refusal(`it uses ${node.text} before it is declared`);
        }

        parameters.add(node.text);
        localSymbols.add(symbol);
      });
    }

    forEachIdentifier(sourceFile, (node) => {
      if (isInside(node)) {
        return;
      }

      if (ownNames.has(node.text)) {
        const declarations = symbolOf(node)?.declarations ?? [];
        if (declarations.some(isInside)) {
          throw new Refusal(`${node.text} is used after the block`);
        }
      }

      if (hasClosure && parameters.has(node.text) && isWritten(typescript, node)) {
        const symbol = symbolOf(node);
        if (symbol && localSymbols.has(symbol)) {
          throw new Refusal(`a callback in it reads ${node.text}, which changes elsewhere`);
        }
      }
    });

    return { ...flags, parameters: [...parameters], usesModuleNames: [...moduleNames] };
  };

  return {
    hasSyntaxErrors,
    isModule: typescript.isExternalModule(sourceFile),
    importOffset: findImportOffset(typescript, sourceFile),
    narrow: (start, end) => findStatements(typescript, sourceFile, start, end),
    analyze: (start, end) => {
      try {
        return { ok: true, plan: analyzeOrThrow(start, end) };
      } catch (error) {
        if (error instanceof Refusal) {
          return { ok: false, reason: error.message };
        }
        throw error;
      }
    },
  };
}

export function canInsertLineComments(
  typescript: TypeScript,
  filePath: string,
  text: string,
  offsets: number[],
): boolean {
  const sourceFile = typescript.createSourceFile(
    filePath,
    text,
    typescript.ScriptTarget.Latest,
    true,
    scriptKindFor(typescript, filePath),
  );

  const isUnsafe = (node: ts.Node, offset: number): boolean => {
    const start = node.getStart(sourceFile);
    if (offset <= start || offset >= node.end) {
      return false;
    }

    if (
      typescript.isJsxElement(node) ||
      typescript.isJsxFragment(node) ||
      typescript.isTemplateExpression(node) ||
      typescript.isNoSubstitutionTemplateLiteral(node)
    ) {
      return true;
    }

    return node.getChildren(sourceFile).some((child) => isUnsafe(child, offset));
  };

  return offsets.every((offset) => !isUnsafe(sourceFile, offset));
}
