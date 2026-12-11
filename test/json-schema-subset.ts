// A small JSON Schema (2020-12) validator for the keywords the repository's schemas use: $ref to local $defs, type,
// const, enum, oneOf, required, properties, additionalProperties, items, minimum, minLength and pattern. Tests use it
// to check that a document and its parser agree with the published schema; it is not a general validator.
type Schema = Record<string, unknown>;

function typeOf(value: unknown) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function matchesType(value: unknown, type: string) {
  const actual = typeOf(value);
  return actual === type || (type === "number" && actual === "integer");
}

const SUPPORTED = new Set([
  "$schema", "$id", "$ref", "$defs", "title", "description", "type", "const", "enum", "oneOf", "required", "properties",
  "additionalProperties", "items", "minimum", "minLength", "pattern",
]);

/** The errors of `value` against `schema` (empty when valid), each with its JSON pointer. */
export function validateJsonSchema(root: Schema, value: unknown): string[] {
  const check = (schema: Schema, current: unknown, at: string) => {
    const errors: string[] = [];
    visit(schema, current, at, errors);
    return errors;
  };
  const visit = (schema: Schema, current: unknown, at: string, errors: string[]): void => {
    for (const key of Object.keys(schema)) if (!SUPPORTED.has(key)) throw new Error(`json-schema-subset does not support '${key}' (${at})`);
    if (typeof schema.$ref === "string") {
      const name = /^#\/\$defs\/(.+)$/.exec(schema.$ref)?.[1];
      const target = name && (root.$defs as Record<string, Schema> | undefined)?.[name];
      if (!target) throw new Error(`unresolved $ref ${schema.$ref}`);
      visit(target, current, at, errors);
    }
    if (schema.type !== undefined) {
      const types = Array.isArray(schema.type) ? schema.type as string[] : [schema.type as string];
      if (!types.some((type) => matchesType(current, type))) { errors.push(`${at}: must be ${types.join(" or ")}`); return; }
    }
    if ("const" in schema && JSON.stringify(schema.const) !== JSON.stringify(current)) errors.push(`${at}: must be ${JSON.stringify(schema.const)}`);
    if (Array.isArray(schema.enum) && !schema.enum.some((option) => JSON.stringify(option) === JSON.stringify(current))) errors.push(`${at}: must be one of ${JSON.stringify(schema.enum)}`);
    if (Array.isArray(schema.oneOf)) {
      const passing = (schema.oneOf as Schema[]).filter((option) => check(option, current, at).length === 0);
      if (passing.length !== 1) errors.push(`${at}: must match exactly one of ${schema.oneOf.length} options (matched ${passing.length})`);
    }
    if (typeof schema.minimum === "number" && typeof current === "number" && current < schema.minimum) errors.push(`${at}: must be >= ${schema.minimum}`);
    if (typeof schema.minLength === "number" && typeof current === "string" && current.length < schema.minLength) errors.push(`${at}: must have length >= ${schema.minLength}`);
    if (typeof schema.pattern === "string" && typeof current === "string" && !new RegExp(schema.pattern, "u").test(current)) errors.push(`${at}: must match ${schema.pattern}`);
    if (typeOf(current) === "object") {
      const object = current as Record<string, unknown>;
      for (const key of (schema.required as string[] | undefined) ?? []) if (!(key in object)) errors.push(`${at}: requires '${key}'`);
      const properties = (schema.properties as Record<string, Schema> | undefined) ?? {};
      for (const [key, child] of Object.entries(object)) {
        if (key in properties) visit(properties[key]!, child, `${at}/${key}`, errors);
        else if (schema.additionalProperties === false) errors.push(`${at}: has unknown property '${key}'`);
        else if (typeof schema.additionalProperties === "object") visit(schema.additionalProperties as Schema, child, `${at}/${key}`, errors);
      }
    }
    if (Array.isArray(current) && typeof schema.items === "object") {
      current.forEach((child, index) => visit(schema.items as Schema, child, `${at}/${index}`, errors));
    }
  };
  return check(root, value, "");
}
