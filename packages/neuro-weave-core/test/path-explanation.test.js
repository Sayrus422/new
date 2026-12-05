import test from "node:test";
import assert from "node:assert/strict";
import { createModel, createNode, createRelation, explainCausalPath } from "../src/index.js";

function pathModel() {
  const nodes = ["a","b","c","d","e"].map(id => createNode({ id, type: "entity", label: id.toUpperCase() }));
  const relations = [
    createRelation({ id: "r-ab", source: "a", target: "b", type: "causes" }),
    createRelation({ id: "r-bd", source: "b", target: "d", type: "causes" }),
    createRelation({ id: "r-ac", source: "a", target: "c", type: "causes" }),
    createRelation({ id: "r-cd", source: "c", target: "d", type: "causes" }),
    createRelation({ id: "r-de", source: "d", target: "e", type: "causes" })
  ];
  return createModel({ id: "path-model", name: "Path model", nodes, relations });
}

test("explains the shortest causal path with ordered node and relation details", () => {
  const result = explainCausalPath(pathModel(), { from: "a", to: "e" });
  assert.equal(result.status, "found");
  assert.deepEqual(result.path.nodeIds, ["a", "b", "d", "e"]);
  assert.deepEqual(result.path.relationIds, ["r-ab", "r-bd", "r-de"]);
  assert.equal(result.path.steps[0].reason.includes("shortest path"), true);
  assert.equal(result.selectionReason.includes("fewest relations"), true);
});
test("returns alternative shortest paths in deterministic relation-ID order", () => {
  const result = explainCausalPath(pathModel(), { from: "a", to: "d" });
  assert.deepEqual(result.path.relationIds, ["r-ab", "r-bd"]);
  assert.deepEqual(result.alternatives.map(item => item.relationIds), [["r-ac", "r-cd"]]);
  assert.equal(result.searchSummary.shortestPathCount, 2);
});
test("returns only equal-length shortest alternatives, not longer routes", () => {
  const result = explainCausalPath(pathModel(), { from: "a", to: "e" });
  assert.equal(result.alternatives.length, 1);
  assert.deepEqual(result.alternatives[0].relationIds, ["r-ac", "r-cd", "r-de"]);
  assert.equal(result.path.relationIds.length, 3);
});
test("applies the relation type filter without conflating dependency with causation", () => {
  const model = pathModel();
  for (const relation of model.relations) relation.type = "depends-on";
  const causalOnly = explainCausalPath(model, { from: "a", to: "e" });
  const withDependency = explainCausalPath(model, { from: "a", to: "e", relationTypes: ["causes", "depends-on"] });
  assert.equal(causalOnly.status, "not-found");
  assert.equal(withDependency.status, "found");
});
test("reports missing paths without inventing a route", () => {
  const result = explainCausalPath(pathModel(), { from: "e", to: "a" });
  assert.equal(result.status, "not-found");
  assert.equal(result.path, null);
  assert.equal(result.diagnostics[0].code, "PATH_NOT_FOUND");
});
test("supports a zero-edge path when source equals target", () => {
  const result = explainCausalPath(pathModel(), { from: "a", to: "a" });
  assert.equal(result.status, "found");
  assert.deepEqual(result.path.nodeIds, ["a"]);
  assert.deepEqual(result.path.relationIds, []);
});
test("rejects unknown endpoints and invalid search options", () => {
  assert.equal(explainCausalPath(pathModel(), { from: "missing", to: "a" }).diagnostics[0].code, "PATH_ENDPOINT_INVALID");
  assert.equal(explainCausalPath(pathModel(), { from: "a", to: "e", relationTypes: [] }).diagnostics[0].code, "PATH_RELATION_TYPES_INVALID");
  assert.equal(explainCausalPath(pathModel(), { from: "a", to: "e", relationTypes: ["not-a-relation"] }).diagnostics[0].code, "PATH_RELATION_TYPES_INVALID");
  assert.equal(explainCausalPath(pathModel(), { from: "a", to: "e", maxAlternatives: 100 }).diagnostics[0].code, "PATH_ALTERNATIVE_LIMIT_INVALID");
});
test("rejects invalid source models before path search", () => {
  const model = pathModel();
  model.relations.push(createRelation({ id: "broken", source: "missing", target: "a", type: "causes" }));
  assert.equal(explainCausalPath(model, { from: "a", to: "e" }).status, "invalid");
});
