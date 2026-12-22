/** Test-only projection of registered display wrappers; no policy/API calls are projected. */
import ts from "typescript";
import { legacyDisplaySource } from "../../../../apps/web/__tests__/legacy-display-source";
const names = new Set(["expansionCopy", "closureCopy", "accountCopy"]);
export function translatedDisplaySource(input: string): string {
  if (!["expansionCopy.", "closureCopy.", "accountCopy.", "ownedPresentationText", "captureDisplayPlan", "data-"].some(fragment => input.includes(fragment))) return input;
  const parsed = ts.createSourceFile("display.tsx", input, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "text" && names.has(node.expression.expression.getText(parsed)) && node.arguments.length === 1) {
      edits.push({start: node.expression.getStart(parsed), end: node.expression.end, text: "expansionCopy.text"});
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  let source = input;
  for (const edit of edits.sort((a,b) => b.start-a.start)) source = source.slice(0, edit.start)+edit.text+source.slice(edit.end);
  return legacyDisplaySource(source);
}

/** Recognize the original direct re-export or its locale-provider wrapper.
 * The actual imported enterprise gate must surround the original children. */
export function hasEnterpriseLayoutGate(source: string): boolean {
  const file = ts.createSourceFile("layout.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const moduleName = "../../../components/surface/EnterpriseSurfaceLayout";
  if (file.statements.some(n => ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text === moduleName && n.exportClause && ts.isNamedExports(n.exportClause) && n.exportClause.elements.some(e => e.name.text === "default" && !e.propertyName))) return true;
  const entry = file.statements.find(n => ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text === moduleName && n.importClause?.name);
  if (!entry || !ts.isImportDeclaration(entry)) return false;
  const gate = entry.importClause!.name!.text;
  const fn = file.statements.find(n => ts.isFunctionDeclaration(n) && n.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) && n.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
  if (!fn || !ts.isFunctionDeclaration(fn) || !fn.body) return false;
  const returns: ts.ReturnStatement[] = [];
  const collectReturns = (node: ts.Node): void => {
    if (ts.isReturnStatement(node)) returns.push(node);
    ts.forEachChild(node, collectReturns);
  };
  collectReturns(fn.body);
  if (returns.length !== 1 || !returns[0].expression) return false;
  let value = returns[0].expression;
  while (ts.isParenthesizedExpression(value)) value = value.expression;
  const unwrap = (node: ts.Expression): boolean => {
    if (!ts.isJsxElement(node)) return false;
    const children = node.children.filter(n => !(ts.isJsxText(n) && !n.text.trim()));
    if (children.length !== 1) return false;
    if (node.openingElement.tagName.getText(file) === gate) {
      let child = children[0];
      while (ts.isJsxElement(child)) {
        const nested = child.children.filter(n => !(ts.isJsxText(n) && !n.text.trim()));
        if (nested.length !== 1) return false;
        child = nested[0];
      }
      return ts.isJsxExpression(child) && child.expression?.getText(file) === "children";
    }
    return ts.isJsxElement(children[0]) && unwrap(children[0]);
  };
  return unwrap(value);
}

const advisoryBoundary = "These are deterministic metadata observations. They are advisory workflow signals only: they do not establish authenticity, factual truth, or legal admissibility.";
export function isExactAdvisoryBoundaryLiteral(literal: string): boolean {
  return literal === JSON.stringify(advisoryBoundary);
}
const negativeCopy = [
  "Verification proves continuity of the recorded state. It does not prove that the underlying material is true, complete, authored by a specific person, captured on a specific device, or admissible in any specific proceeding.",
  "Verification reports and packages are reviewer-ready technical materials. They are not legal opinions, expert reports, or court-admissible determinations.",
  "Advisory only. It answers questions about using PROOVRA and does not determine whether evidence is authentic, or give legal advice.",
  "PROOVRA records what you decide. It does not assert that content is authentic.",
];
export function removeExactNegativeCopy(source: string): string {
  // Match a whole literal: removing "not" or adding a claim invalidates it.
  for (const text of negativeCopy) source = source.replaceAll(JSON.stringify(text), '""');
  return source;
}
const productVocabulary: Readonly<Record<string, string[]>> = {
  "app/(app)/organizations/page.tsx": ["), and Team members are invited into your Personal Workspace. Open a workspace from"],
  "app/request-demo/page.tsx": ["Teams involved"],
  "components/reviewer-experience/ReviewerBulkOpsBar.tsx": ["Bulk review actions are available to workspace owners and admins on the Team plan. Open each review individually from the list below."],
};
export function removeExactProductVocabulary(source: string, file: string): string {
  for (const text of productVocabulary[file] ?? []) source = source.replaceAll(JSON.stringify(text), '""');
  return source;
}

/** Keep visible JSX copy in lexical overclaim checks after display projection. */
export function jsxDisplayLiterals(source: string): string[] {
  const file = ts.createSourceFile("display.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node) && node.text.trim()) out.push(JSON.stringify(node.text.trim()));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}
