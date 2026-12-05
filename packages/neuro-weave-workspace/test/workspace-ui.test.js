import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const app=readFileSync(new URL("../app.js",import.meta.url),"utf8");

test("every static app DOM selector resolves to an element in the workspace document",()=>{
  const selectors=[...app.matchAll(/document\.querySelector\(["']#([a-z0-9-]+)["']\)/g)].map(match=>match[1]);
  const missing=[...new Set(selectors)].filter(id=>!html.includes('id="'+id+'"')&&!html.includes("id='"+id+"'"));
  assert.deepEqual(missing,[]);
});

test("semantic editor, history and explanation controls are present and wired",()=>{
  for(const id of ["undo-command","redo-command","save-project","export-project","import-project","add-node","add-relation","edit-selected","delete-selected","editor-panel","editor-form","edit-status","history-list","history-count","semantic-explanation"])
    assert.ok(html.includes('id="'+id+'"')||html.includes("id='"+id+"'"),"missing HTML control "+id);
  for(const selector of ["#undo-command","#redo-command","#save-project","#export-project","#import-project","#add-node","#add-relation","#edit-selected","#delete-selected"])
    assert.ok(app.includes(selector),"missing event wiring for "+selector);
  assert.match(app,/createCommandHistoryController/);
  assert.match(app,/explainWorkspaceElement/);
  assert.match(app,/createProjectEnvelope/);
  assert.match(app,/parseProject/);
  assert.match(app,/saveProjectToStorage/);
  assert.match(app,/loadProjectFromStorage/);
});

test("Patch Proposal review control and preview region are wired without applying changes",()=>{
  assert.ok(html.includes("id=\"import-proposal\""));
  assert.ok(html.includes("id=\"proposal-preview\""));
  assert.match(app,/previewPatchProposal/);
  assert.match(app,/validatePatchProposal/);
  assert.match(app,/previewProposalFile/);
  assert.match(app,/no model changes applied/);
  assert.match(app,/reviewPatchProposal/);
  assert.match(app,/applyAcceptedPatchProposal/);
  assert.match(app,/accept-proposal/);
  assert.match(app,/reject-proposal/);
  assert.match(app,/apply-proposal/);
  assert.match(app,/analyzePatchConflict/);
  assert.match(app,/rebasePatchProposal/);
  assert.match(app,/rebase-proposal/);
});
