// packages/scorers/src/scorers/json-schema.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | zero-dep JSON Schema scorer

import { createScorer } from "evalvcr/scorer";
import type { Scorer } from "evalvcr/types";

export interface JsonSchemaNode {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object" | "null";
  enum?: unknown[];
  const?: unknown;
  required?: string[];
  properties?: Record<string, JsonSchemaNode>;
  items?: JsonSchemaNode;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
}

export interface JsonSchemaOptions { name?: string; parseJson?: boolean; }

function validateNode(val: unknown, schema: JsonSchemaNode, path: string, errors: string[]): void {
  if (schema.const !== undefined && val !== schema.const) errors.push(`${path}: expected constant`);
  if (schema.enum && !schema.enum.includes(val)) errors.push(`${path}: value not in enum`);
  if (schema.type) {
    const kind = val === null ? "null" : Array.isArray(val) ? "array" : typeof val;
    const ok = schema.type === "integer" ? typeof val === "number" && Number.isInteger(val) : kind === schema.type;
    if (!ok) {
      errors.push(`${path}: expected ${schema.type}, got ${kind}`);
      return;
    }
  }
  if (typeof val === "string") {
    if (schema.minLength !== undefined && val.length < schema.minLength) errors.push(`${path}: minLength`);
    if (schema.maxLength !== undefined && val.length > schema.maxLength) errors.push(`${path}: maxLength`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(val)) errors.push(`${path}: pattern`);
  }
  if (typeof val === "number") {
    if (schema.minimum !== undefined && val < schema.minimum) errors.push(`${path}: minimum`);
    if (schema.maximum !== undefined && val > schema.maximum) errors.push(`${path}: maximum`);
  }
  if (Array.isArray(val) && schema.items) {
    val.forEach((item, idx) => validateNode(item, schema.items!, `${path}[${idx}]`, errors));
  }
  if (typeof val === "object" && val !== null && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj) || obj[key] === undefined) errors.push(`${path}.${key}: required`);
    }
    for (const [key, propSchema] of Object.entries(schema.properties ?? {})) {
      if (key in obj && obj[key] !== undefined) validateNode(obj[key], propSchema, `${path}.${key}`, errors);
    }
  }
}

export function jsonSchema(schema: JsonSchemaNode, options: JsonSchemaOptions = {}): Scorer {
  const name = options.name ?? "jsonSchema";
  const parseJson = options.parseJson ?? true;

  return createScorer({
    name,
    description: "Validates JSON output structure against a deterministic JSON Schema subset",
    scorer(ctx) {
      let target: unknown = ctx.output;
      if (typeof target === "string" && parseJson) {
        try {
          target = JSON.parse(target);
        } catch (err) {
          return { score: 0, passed: false, metadata: { errors: [`$: invalid JSON (${(err as Error).message})`] } };
        }
      }
      const errors: string[] = [];
      validateNode(target, schema, "$", errors);
      return { score: errors.length === 0 ? 1 : 0, passed: errors.length === 0, metadata: { errors } };
    },
  });
}
