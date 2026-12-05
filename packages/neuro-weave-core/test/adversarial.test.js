import test from "node:test";
import assert from "node:assert/strict";
import {
  createModel, createNode, createRelation,
  analyzeReachability, analyzeCausalCycles, explainCausalPath,
  analyzeImpact, createMigrationRegistry, generateRemediationProposals,
  createDiagnostic, reviewRemediationProposal
} from "../src/index.js";

function causalChain(size) {
  const states = Array.from({ length: size }, (_, i) =>
    createNode({ id: `s-${String(i).padStart(3, "0")}`, type: "state", label: `State ${i}` })
  );
  const transitions = Array.from({ length: size - 1 }, (_, i) =>
    createNode({ id: `t-${String(i).padStart(3, "0")}`, type: "transition", label: `Transition ${i}`, properties: { activation: "any" } })
  );
  const relations = [];
  for (let i = 0; i < size - 1; i += 1) {
    relations.push(createRelation({ id: `in-${i}`, source: states[i].id, target: transitions[i].id, type: "causes" }));
    relations.push(createRelation({ id: `out-${i}`, source: transitions[i].id, target: states[i + 1].id, type: "causes" }));
  }
  return createModel({ id: "large-chain", name: "Large chain", nodes: [...states, ...transitions], relations });
}

test("reachability is invariant to node and relation declaration order", () => {
  const model = causalChain(12);
  const forward = analyzeReachability(model, { initialStateIds: ["s-000"] });
  const reversed = createModel({
    id: model.id, name: model.name,
    nodes: [...model.nodes].reverse(),
    relations: [...model.relations].reverse()
  });
  const backward = analyzeReachability(reversed, { initialStateIds: ["s-000"] });
  assert.deepEqual(backward, forward);
});
test("reachability handles a long finite transition chain", () => {
  const result = analyzeReachability(causalChain(180), { initialStateIds: ["s-000"] });
  assert.equal(result.status, "complete");
  assert.equal(result.reachableStateIds.length, 180);
  assert.deepEqual(result.unreachableStateIds, []);
});
test("SCC results are invariant to node and relation order", () => {
  const nodes = ["a","b","c","d"].map(id => createNode({ id, type: "entity", label: id }));
  const relations = [
    createRelation({ id: "r1", source: "a", target: "b", type: "causes" }),
    createRelation({ id: "r2", source: "b", target: "c", type: "causes" }),
    createRelation({ id: "r3", source: "c", target: "a", type: "causes" }),
    createRelation({ id: "r4", source: "c", target: "d", type: "causes" })
  ];
  const model = createModel({ id: "scc-order", name: "SCC order", nodes, relations });
  const reverse = createModel({ id: model.id, name: model.name, nodes: [...nodes].reverse(), relations: [...relations].reverse() });
  assert.deepEqual(analyzeCausalCycles(reverse), analyzeCausalCycles(model));
});
test("SCC handles a 300-node cycle without enumerating every simple cycle", () => {
  const nodes = Array.from({ length: 300 }, (_, i) => createNode({ id: `n-${String(i).padStart(3, "0")}`, type: "entity", label: "N" }));
  const relations = nodes.map((node, i) => createRelation({
    id: `r-${String(i).padStart(3, "0")}`,
    source: node.id,
    target: nodes[(i + 1) % nodes.length].id,
    type: "causes"
  }));
  const result = analyzeCausalCycles(createModel({ id: "large-scc", name: "Large SCC", nodes, relations }));
  assert.equal(result.components.length, 1);
  assert.equal(result.components[0].nodeIds.length, 300);
});
test("path alternative cap reports truncation instead of an exact total", () => {
  const source = createNode({ id: "source", type: "entity", label: "Source" });
  const target = createNode({ id: "target", type: "entity", label: "Target" });
  const mids = ["a","b","c","d"].map(id => createNode({ id, type: "entity", label: id }));
  const relations = mids.flatMap(node => [
    createRelation({ id: `in-${node.id}`, source: "source", target: node.id, type: "causes" }),
    createRelation({ id: `out-${node.id}`, source: node.id, target: "target", type: "causes" })
  ]);
  const result = explainCausalPath(createModel({ id: "many-paths", name: "Many paths", nodes: [source, target, ...mids], relations }), {
    from: "source", to: "target", maxAlternatives: 2
  });
  assert.equal(result.alternatives.length, 2);
  assert.equal(result.searchSummary.alternativesTruncated, true);
  assert.equal(result.searchSummary.shortestPathCount, null);
  assert.equal(result.searchSummary.shortestPathCountLowerBound, 4);
});
test("path search terminates on cyclic graphs and still finds a directed route", () => {
  const nodes = ["a","b","c","d"].map(id => createNode({ id, type: "entity", label: id }));
  const relations = [
    createRelation({ id: "ab", source: "a", target: "b", type: "causes" }),
    createRelation({ id: "ba", source: "b", target: "a", type: "causes" }),
    createRelation({ id: "bc", source: "b", target: "c", type: "causes" }),
    createRelation({ id: "cd", source: "c", target: "d", type: "causes" })
  ];
  const result = explainCausalPath(createModel({ id: "cyclic-path", name: "Cyclic path", nodes, relations }), { from: "a", to: "d" });
  assert.equal(result.status, "found");
  assert.deepEqual(result.path.nodeIds, ["a", "b", "c", "d"]);
});
test("impact traversal terminates on cyclic dependency graphs", () => {
  const nodes = ["a","b","c","d"].map(id => createNode({ id, type: "entity", label: id }));
  const relations = [
    createRelation({ id: "ab", source: "a", target: "b", type: "depends-on" }),
    createRelation({ id: "bc", source: "b", target: "c", type: "depends-on" }),
    createRelation({ id: "ca", source: "c", target: "a", type: "depends-on" }),
    createRelation({ id: "cd", source: "c", target: "d", type: "depends-on" })
  ];
  const result = analyzeImpact(createModel({ id: "cyclic-impact", name: "Cyclic impact", nodes, relations }), { nodeId: "a" });
  assert.equal(result.affectedNodeIds.length, 4);
  assert.deepEqual(result.downstreamNodeIds, ["b", "c", "d"]);
});
test("migration registry safely terminates when only a cyclic route exists", async () => {
  const registry = createMigrationRegistry();
  registry.register({ from: "v:a", to: "v:b", migrate: model => ({ model: { ...model, schema: "v:b" }, diagnostics: [] }) });
  registry.register({ from: "v:b", to: "v:a", migrate: model => ({ model: { ...model, schema: "v:a" }, diagnostics: [] }) });
  await assert.rejects(registry.migrate({ schema: "v:a" }, "v:c"), error => error.code === "MIGRATION_PATH_NOT_FOUND");
});
test("model factories reject cyclic, sparse, and non-finite JSON payloads", () => {
  const cyclic = {}; cyclic.self = cyclic;
  assert.throws(() => createModel({ id: "x", name: "x", metadata: cyclic }), error => error.code === "MODEL_METADATA_INVALID");
  const sparse = []; sparse.length = 1;
  assert.throws(() => createNode({ id: "n", type: "entity", label: "N", properties: { values: sparse } }), error => error.code === "NODE_PROPERTIES_INVALID");
  assert.throws(() => createNode({ id: "n", type: "entity", label: "N", properties: { value: Number.POSITIVE_INFINITY } }), error => error.code === "NODE_PROPERTIES_INVALID");
});
test("remediation review is immutable and does not change model data", () => {
  const source = createDiagnostic({
    code: "PATH_NOT_FOUND", severity: "warning", explanation: "Missing route.",
    affectedIds: ["a", "b"], remediation: "Review route evidence."
  });
  const proposal = generateRemediationProposals([source])[0];
  const reviewed = reviewRemediationProposal(proposal, {
    decision: "approved", reviewerId: "reviewer", reviewedAt: "2026-12-05T13:00:00.000Z"
  });
  assert.equal(proposal.status, "proposed");
  assert.equal(reviewed.status, "approved");
  assert.deepEqual(reviewed.proposedChanges, []);
  assert.equal(Object.isFrozen(reviewed), true);
});
