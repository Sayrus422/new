import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function schema() {
  return JSON.parse(await readFile(new URL("../schema/neuro-weave-ir.schema.json", import.meta.url), "utf8"));
}

test("publishes the normative NeuroWeave IR 0.1 schema", async () => {
  const value = await schema();
  assert.equal(value.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(value.properties.schema.const, "neuro-weave/ir@0.1");
  assert.equal(value.additionalProperties, false);
  assert.ok(value.required.includes("sourceModelRef"));
  assert.ok(value.required.includes("sourceScenarioRefs"));
  assert.ok(value.required.includes("executionPolicy"));
  assert.ok(value.required.includes("executionReadiness"));
  assert.deepEqual(value.properties.executionReadiness.enum, ["candidate", "analysis-only"]);
});

test("keeps the Four-Rail operation contracts independent", async () => {
  const value = await schema();
  const operation = value.$defs.operation;
  for (const field of ["inputs", "outputs", "executionDependencies", "causalInputs", "causalOutputs",
    "guards", "effects", "temporalPolicies", "capabilityRequirements", "resourceRequirements",
    "evidenceObligations", "sourceRefs", "observability"]) {
    assert.ok(operation.required.includes(field), `Missing required operation rail/contract: ${field}`);
    assert.ok(Object.hasOwn(operation.properties, field), `Missing operation property: ${field}`);
  }
  assert.equal(operation.additionalProperties, false);
  assert.ok(operation.properties.opcode.enum.includes("relation.evaluate"));
  assert.ok(operation.properties.relationType.enum.includes("depends-on"));
  const referenceTypes = value.$defs.typeDefinition.oneOf.find(item => item.properties?.kind?.const === "reference")
    .properties.typeId.enum;
  assert.ok(referenceTypes.includes("nw.intent-ref"));
  assert.ok(referenceTypes.includes("nw.observation-ref"));
});

test("preserves unresolved semantics instead of assigning permissive defaults", async () => {
  const value = await schema();
  const guardVariants = value.$defs.guardBinding.oneOf;
  const effectVariants = value.$defs.effectBinding.oneOf;
  const temporalVariants = value.$defs.temporalPolicyBinding.oneOf;
  assert.ok(guardVariants.some(item => item.properties?.status?.const === "unresolved"));
  assert.ok(effectVariants.some(item => item.properties?.status?.const === "unresolved"));
  assert.ok(temporalVariants.some(item => item.properties?.status?.const === "unresolved"));
  assert.ok(guardVariants.some(item => item.properties?.status?.const === "absent"));
  assert.ok(effectVariants.some(item => item.properties?.status?.const === "absent"));
});

test("requires explicit resource units and unknown-value provenance", async () => {
  const value = await schema();
  const resource = value.$defs.resourceRequirement;
  assert.ok(resource.required.includes("dimension"));
  assert.ok(resource.required.includes("unit"));
  assert.ok(resource.required.includes("amount"));
  assert.ok(resource.required.includes("provenance"));
  for (const field of ["profileId", "profileDigest", "demandId", "capacity", "capacityProvenance"]) {
    assert.ok(resource.required.includes(field));
  }
  assert.ok(resource.allOf.some(item => item.if?.properties?.provenance?.const === "unknown" &&
    item.then?.properties?.amount?.type === "null"));
});

test("requires deterministic logical scheduling and bounded operations", async () => {
  const value = await schema();
  const policy = value.$defs.executionPolicy;
  assert.equal(policy.properties.deterministic.const, true);
  assert.equal(policy.properties.logicalClock.const, "integer-ticks");
  assert.equal(policy.properties.sameTickOrder.const, "stable-source-sequence");
  assert.equal(policy.properties.maxOperationCount.minimum, 1);
});
