import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const visited = new Set();
const names = new Set();
function sourceFile(file) {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  return source;
}
function resolveModule(from, specifier) {
  const base = path.resolve(path.dirname(from), specifier);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
}
function collectExports(file) {
  if (visited.has(file)) return;
  visited.add(file);
  for (const statement of sourceFile(file).statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) names.add(element.name.text);
      } else if (!statement.exportClause && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        const target = resolveModule(file, statement.moduleSpecifier.text);
        if (target) collectExports(target);
      }
    }
    if (!statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) names.add(statement.name.text);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
    }
  }
}
collectExports(path.resolve("blocks/src/index.ts"));

let bad = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.tsx?$/.test(entry.name)) {
      for (const statement of sourceFile(file).statements) {
        if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== "@twodb/blocks") continue;
        const bindings = statement.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings)) continue;
        for (const element of bindings.elements) {
          if (element.isTypeOnly || statement.importClause?.isTypeOnly) continue;
          const imported = (element.propertyName ?? element.name).text;
          if (!names.has(imported)) {
            console.log(`${file}: missing value export ${element.name.text}`);
            bad++;
          }
        }
      }
    }
  }
}
for (const plugin of fs.readdirSync("plugins")) {
  if (fs.existsSync(`plugins/${plugin}/src/ui`)) walk(`plugins/${plugin}/src/ui`);
}
console.log(`Missing runtime imports: ${bad}`);
process.exitCode = bad ? 1 : 0;
