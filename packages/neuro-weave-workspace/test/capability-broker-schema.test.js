import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const schema=JSON.parse(readFileSync(new URL("../../neuro-weave-core/schema/neuro-weave-capability-broker.schema.json",import.meta.url),"utf8"));
test("Capability Broker contract publishes distinct request, grant and decision schemas",()=>{
 assert.equal(schema.$schema,"https://json-schema.org/draft/2020-12/schema");
 assert.deepEqual(schema.oneOf.map(item=>item.$ref),["#/$defs/request","#/$defs/grant","#/$defs/decision"]);
 assert.deepEqual(Object.keys(schema.$defs).sort(),["budget","decision","grant","lease","principal","request","resource"]);
});
test("Capability grants bind exact principal, action, resource, effect, expiry, policy and finite budgets",()=>{
 const grant=schema.$defs.grant;
 for(const field of ["issuer","subject","projectId","capabilityId","actions","resource","effectClass","confirmationRequired","issuedAt","expiresAt","policyId","policyRevision","budget","integrity"])
  assert.ok(grant.required.includes(field),field+" must be required");
 assert.equal(grant.properties.actions.items.pattern,"^[^*]+$");
 assert.equal(grant.properties.integrity.properties.algorithm.const,"ed25519");
});
test("Capability requests bind exact execution context and decisions distinguish allow, deny and confirmation",()=>{
 const request=schema.$defs.request;
 for(const field of ["principalId","projectId","modelId","modelVersion","executionId","operationId","capabilityId","action","resource","idempotencyKey","budget"])
  assert.ok(request.required.includes(field),field+" must be required");
 const decision=schema.$defs.decision;
 assert.deepEqual(decision.properties.outcome.enum,["allow","deny","require-confirmation"]);
 assert.equal(decision.allOf.length,2);
});
