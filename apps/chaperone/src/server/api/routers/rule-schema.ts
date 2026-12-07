import { z } from "zod";

import type { Action, Condition, FieldOp } from "~/server/chaperone/rule-types";

const value: z.ZodType = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(value)]),
);

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionSchema) }).strict(),
    z.object({ any: z.array(conditionSchema) }).strict(),
    z.object({ not: conditionSchema }).strict(),
    z
      .object({
        path: z.string().min(1),
        op: z.enum(["eq", "in", "contains", "matches", "exists", "gt", "lt"]),
        value: value.optional(),
      })
      .strict(),
  ]),
) as z.ZodType<Condition>;

const fieldOp: z.ZodType<FieldOp> = z.union([
  z.object({ path: z.string(), op: z.literal("remove") }),
  z.object({ path: z.string(), op: z.literal("set"), value }),
  z.object({ path: z.string(), op: z.literal("pseudonymize") }),
  z.object({
    path: z.string(),
    op: z.literal("truncate"),
    length: z.number().int().min(0),
  }),
  z.object({
    path: z.string(),
    op: z.literal("filter"),
    where: conditionSchema,
  }),
]) as z.ZodType<FieldOp>;

export const actionSchema: z.ZodType<Action> = z.union([
  z.object({ type: z.literal("allow") }),
  z.object({
    type: z.literal("deny"),
    reason: z.string().min(1),
    disclosure: z.enum(["explain", "opaque"]).optional(),
  }),
  z.object({ type: z.literal("drop") }),
  z.object({ type: z.literal("notify"), message: z.string().min(1) }),
  z.object({
    type: z.literal("transform"),
    keep: z.array(z.string()).optional(),
    ops: z.array(fieldOp).optional(),
  }),
]) as z.ZodType<Action>;
