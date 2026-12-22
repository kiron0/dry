export const scannableGlob = "**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}";

const typeScriptPath = /\.(?:ts|tsx|mts|cts)$/i;
const explicitModulePath = /\.(?:mjs|cjs|mts|cts)$/i;
const declarationPath = /\.d\.[cm]?ts$/i;

export function isTypeScriptPath(path: string): boolean {
  return typeScriptPath.test(path);
}

export function hasExplicitModuleExtension(path: string): boolean {
  return explicitModulePath.test(path);
}

export function isDeclarationPath(path: string): boolean {
  return declarationPath.test(path);
}
