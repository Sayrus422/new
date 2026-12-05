import { validateModel } from "../../neuro-weave-core/src/validator.js";
import { analyzeImpact } from "../../neuro-weave-core/src/impact-analysis.js";
import { analyzeConstraintConflicts } from "../../neuro-weave-core/src/constraint-conflicts.js";

const NODE_ROLES = Object.freeze({
  intent: "Declares an outcome or condition the model aims to satisfy.",
  entity: "Represents a domain object or resource that exists in the modeled world.",
  state: "Represents a modeled condition of an entity or process.",
  transition: "Represents a declared change between modeled conditions.",
  constraint: "Declares a rule, limit or required structural condition.",
  capability: "Declares a capability boundary; presence alone does not grant authorization.",
  observation: "Represents recorded evidence or an observation linked to model elements."
});
const RELATION_ROLES = Object.freeze({
  causes: "Declares a directed causal relationship in the model.",
  permits: "Declares that the source permits the target within the modeled semantics.",
  requires: "Declares a dependency or prerequisite relationship.",
  blocks: "Declares a blocking relationship; guard evaluation may remain unresolved.",
  transforms: "Declares a transformation relationship.",
  observes: "Links an observation to the element it observes.",
  compensates: "Declares a compensating relationship.",
  "depends-on": "Declares a directed dependency."
});

function sorted(items) { return [...items].sort((a,b)=>a.id.localeCompare(b.id)); }

/**
 * Build a traceable, structural explanation for one canonical element.
 * This API reports declared model facts and analyzer outputs, never runtime proof.
 */
export function explainWorkspaceElement(model, elementId) {
  const validation = validateModel(model);
  if (!validation.valid) return { status:"invalid-model", element:null, issues:validation.issues };
  if (typeof elementId !== "string" || !elementId.trim()) {
    return { status:"invalid-target", element:null, issues:[{code:"EXPLANATION_TARGET_INVALID",message:"elementId must be a non-empty canonical ID."}] };
  }
  const node = model.nodes.find(item=>item.id===elementId);
  const relation = model.relations.find(item=>item.id===elementId);
  const element = node ?? relation;
  if (!element) return { status:"not-found", element:null, issues:[{code:"EXPLANATION_ELEMENT_NOT_FOUND",message:"No canonical node or relation has this ID."}] };

  const incoming = node ? sorted(model.relations.filter(item=>item.target===elementId)) : [];
  const outgoing = node ? sorted(model.relations.filter(item=>item.source===elementId)) : [];
  const linkedConstraints = node ? sorted(model.nodes.filter(item=>item.type==="constraint" &&
    model.relations.some(rel=>(rel.type==="permits"||rel.type==="blocks") &&
      ((rel.source===item.id&&rel.target===elementId)||(rel.target===item.id&&rel.source===elementId))))) : [];
  const linkedCapabilities = node ? sorted(model.nodes.filter(item=>item.type==="capability" &&
    model.relations.some(rel=>rel.type==="permits" &&
      ((rel.source===item.id&&rel.target===elementId)||(rel.target===item.id&&rel.source===elementId))))) : [];
  const impact = node
    ? analyzeImpact(model,{nodeId:elementId})
    : analyzeImpact(model,{relationId:elementId});
  const constraints = analyzeConstraintConflicts(model);
  const affectedConstraintIds = new Set(impact.affectedConstraints ?? []);
  const constraintResults = (constraints.constraints ?? [])
    .filter(item=>affectedConstraintIds.has(item.constraintId) || item.constraintId===elementId)
    .map(item=>({...item}));
  const facts = node ? [
    {kind:"identity",label:"Canonical ID",value:node.id,sourceIds:[node.id]},
    {kind:"semantic-type",label:"Semantic type",value:node.type,sourceIds:[node.id]},
    {kind:"role",label:"Declared role",value:NODE_ROLES[node.type]??"No role description is registered for this type.",sourceIds:[node.id]},
    {kind:"provenance",label:"Provenance",value:node.provenance,sourceIds:[node.id]}
  ] : [
    {kind:"identity",label:"Canonical ID",value:relation.id,sourceIds:[relation.id]},
    {kind:"semantic-type",label:"Relation type",value:relation.type,sourceIds:[relation.id]},
    {kind:"role",label:"Declared meaning",value:RELATION_ROLES[relation.type]??"No role description is registered for this relation type.",sourceIds:[relation.id]},
    {kind:"endpoints",label:"Directed endpoints",value:relation.source+" → "+relation.target,sourceIds:[relation.id,relation.source,relation.target]},
    {kind:"provenance",label:"Provenance",value:relation.provenance,sourceIds:[relation.id]}
  ];
  return {
    status:"complete",
    modelRef:{modelId:model.id,modelVersion:model.version},
    element:{kind:node?"node":"relation",id:elementId,type:node?node.type:relation.type},
    facts,
    properties:node?structuredClone(node.properties):{
      guard:structuredClone(relation.guard),effect:structuredClone(relation.effect),
      scope:relation.scope,temporalPolicy:relation.temporalPolicy
    },
    relations:{incoming:incoming.map(item=>({id:item.id,type:item.type,source:item.source,target:item.target})),
      outgoing:outgoing.map(item=>({id:item.id,type:item.type,source:item.source,target:item.target}))},
    linkedConstraints:linkedConstraints.map(item=>({id:item.id,label:item.label,properties:structuredClone(item.properties)})),
    linkedCapabilities:linkedCapabilities.map(item=>({id:item.id,label:item.label,provenance:item.provenance})),
    impact:{status:impact.status,changedElement:impact.changedElement,affectedNodeIds:impact.affectedNodeIds,
      affectedRelationIds:impact.affectedRelationIds,affectedConstraints:impact.affectedConstraints,
      affectedObservations:impact.affectedObservations,explanations:impact.explanations},
    constraintAnalysis:{status:constraints.status,relatedResults:constraintResults,
      diagnostics:(constraints.diagnostics??[]).filter(item=>
        item.affectedIds?.includes(elementId)||constraintResults.some(result=>item.affectedIds?.includes(result.constraintId)))},
    interpretationScope:"declared-structure-only",
    limitations:[
      "This explanation describes declared model structure; it does not prove runtime behavior or real-world causality.",
      "Guards and effects are not evaluated by this structural explanation.",
      "Capability presence is not authorization; external grants and runtime policy are not inferred."
    ]
  };
}
