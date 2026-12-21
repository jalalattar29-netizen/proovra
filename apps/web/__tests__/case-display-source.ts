/** Project only transparent case UI translation calls out of legacy English
 * source assertions. Request bodies, handlers, permissions and all other calls
 * remain in the asserted source. Runtime locale behavior has render coverage. */
import ts from "typescript";
export function caseDisplaySource(input:string):string {
 let source=input;
 for(let pass=0;pass<30;pass++){
  const file=ts.createSourceFile("case.tsx",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const edits:Array<{start:number;end:number;text:string}>=[];
  const visit=(node:ts.Node):void => {
   if(ts.isJsxAttribute(node)&&["data-german-expansion","data-owned-german-copy","data-intake-verify-ui","data-evidence-ui","data-business-ui","data-assurance-ui","data-assurance-original-article-note","data-collaboration-ui","data-advanced-ui","data-public-completion-ui","data-closure-ui"].includes(node.name.getText(file))){
    edits.push({start:node.getFullStart(),end:node.end,text:""});return;
   }
   if(ts.isCallExpression(node)&&node.expression.getText(file)==="captureDisplayPlan"&&node.arguments.length===2&&node.arguments[1].getText(file)==="expansionCopy.locale"){edits.push({start:node.getStart(file),end:node.end,text:node.arguments[0].getText(file)});return;}
   if(ts.isCallExpression(node)&&["expansionCopy.columns","closureCopy.columns"].includes(node.expression.getText(file))&&node.arguments.length===1){edits.push({start:node.getStart(file),end:node.end,text:node.arguments[0].getText(file)});return;}
   if(ts.isCallExpression(node)&&["expansionCopy.text","closureCopy.text"].includes(node.expression.getText(file))&&node.arguments.length===1){
    const value=node.arguments[0],parent=node.parent;
    if(ts.isStringLiteral(value)&&ts.isJsxExpression(parent)){
     if(ts.isJsxAttribute(parent.parent)){
      const tag=parent.parent.parent.parent;
      if(ts.isJsxOpeningElement(tag)||ts.isJsxSelfClosingElement(tag)){edits.push({start:parent.getStart(file),end:parent.end,text:JSON.stringify(value.text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"))});return;}
     }else{
      edits.push({start:parent.getStart(file),end:parent.end,text:value.text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/'/g,"&apos;").replace(/’/g,"&rsquo;")});return;
     }
    }
    if(ts.isJsxExpression(parent)&&!ts.isJsxAttribute(parent.parent)&&ts.isBinaryExpression(value)&&value.operatorToken.kind===ts.SyntaxKind.PlusToken&&ts.isStringLiteral(value.left)){let suffix=value.right;while(ts.isParenthesizedExpression(suffix))suffix=suffix.expression;if(ts.isConditionalExpression(suffix)&&ts.isStringLiteral(suffix.whenTrue)&&ts.isStringLiteral(suffix.whenFalse)&&["|s","ies|y"].includes([suffix.whenTrue.text,suffix.whenFalse.text].sort().join("|"))){edits.push({start:parent.getStart(file),end:parent.end,text:value.left.text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")+"{"+suffix.getText(file)+"}"});return;}}
    edits.push({start:node.getStart(file),end:node.end,text:value.getText(file)});return;
   }
   ts.forEachChild(node,visit);
  };
  visit(file);if(edits.length===0)return source;
  for(const edit of edits.sort((a,b)=>b.start-a.start))source=source.slice(0,edit.start)+edit.text+source.slice(edit.end);
 }
 throw new Error("Case UI projection did not converge");
}
