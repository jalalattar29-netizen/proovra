/** Test-only English presentation projection. It retains conditions, handlers,
 * styles and API/security calls; only existing display translation calls unwrap. */
import ts from "typescript";
import { caseDisplaySource } from "./case-display-source";
export function legacyDisplaySource(input: string): string {
  let source = input;
  for (let pass = 0; pass < 30; pass++) {
    const parsed = ts.createSourceFile("display.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const edits: Array<{ start: number; end: number; text: string }> = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const name = node.expression.getText(parsed);
        const account = name === "accountCopy.text" && node.arguments.length === 1;
        const owned = name === "ownedPresentationText" && node.arguments.length === 2 &&
          ["locale", "expansionCopy.locale"].includes(node.arguments[1].getText(parsed));
        if (account || owned) {
          edits.push({ start: node.getStart(parsed), end: node.end, text: "expansionCopy.text(" + node.arguments[0].getText(parsed) + ")" });
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
    if (!edits.length) return caseDisplaySource(source);
    for (const edit of edits.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  }
  throw new Error("Legacy display projection did not converge");
}
