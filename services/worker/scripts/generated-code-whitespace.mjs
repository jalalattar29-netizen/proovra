/** Keep printer trivia clean without changing strings, template text or emitted code. */
export function normalizeGeneratedCodeWhitespace(source, ts, fileName = 'generated.ts') {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const tree = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  if (tree.parseDiagnostics.length) throw new Error('Cannot normalize invalid TypeScript: ' + fileName);
  const literals = [];
  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isRegularExpressionLiteral(node) || node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail || node.kind === ts.SyntaxKind.JsxText) {
      literals.push([node.getStart(tree), node.getEnd()]);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  const result = source.replace(/[ \t]+(?=\r?$)/gm, (spaces, at) => literals.some(([start, end]) => at < end && at + spaces.length > start) ? spaces : '');
  const options = { fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, sourceMap: false, inlineSourceMap: false, removeComments: false } };
  if (ts.transpileModule(source, options).outputText !== ts.transpileModule(result, options).outputText) {
    throw new Error('Whitespace normalization would change emitted JavaScript: ' + fileName);
  }
  return result;
}
