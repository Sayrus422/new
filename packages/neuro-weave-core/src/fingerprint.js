import { createHash } from "node:crypto";
import { NeuroWeaveError } from "./errors.js";

function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function serialize(value, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (typeof value !== "object" || ancestors.has(value)) {
    throw new NeuroWeaveError("FINGERPRINT_INPUT_INVALID", "Fingerprint input must be acyclic JSON data.");
  }
  ancestors.add(value);
  let result;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.hasOwn(value, index)) throw new NeuroWeaveError("FINGERPRINT_INPUT_INVALID", "Sparse arrays are not valid fingerprint inputs.");
    }
    result = `[${value.map(item => serialize(item, ancestors)).join(",")}]`;
  } else if (isPlainRecord(value)) {
    result = `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${serialize(value[key], ancestors)}`).join(",")}}`;
  } else {
    throw new NeuroWeaveError("FINGERPRINT_INPUT_INVALID", "Fingerprint input may contain only plain JSON objects, arrays, and primitive values.");
  }
  ancestors.delete(value);
  return result;
}

export function canonicalStringify(value) {
  return serialize(value);
}

export function contentDigest(value) {
  return createHash("sha256").update(canonicalStringify(value), "utf8").digest("hex");
}
