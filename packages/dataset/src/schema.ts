import { z } from "zod";

export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const fieldNameSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z_][a-zA-Z0-9_-]*$/, "Use letters, numbers, underscores and hyphens");

export const datasetRowSchema = z.record(fieldNameSchema, jsonValueSchema);

export const datasetDefinitionSchema = z
  .object({
    schemaVersion: z.literal(1),
    rows: z.array(datasetRowSchema).max(10_000),
  })
  .strict();

export type DatasetRow = z.infer<typeof datasetRowSchema>;
export type DatasetDefinition = z.infer<typeof datasetDefinitionSchema>;
