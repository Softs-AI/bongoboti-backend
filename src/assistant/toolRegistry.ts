import Ajv from "ajv";
import { AdminApiError, ForbiddenPathError } from "./adminApiClient";
import {
  calculateTool,
  DisplayToolError,
  rememberPreferenceTool,
  showCardsTool,
  showProductsTool,
} from "./tools/display";
import { readTools } from "./tools/read";
import { writeTools } from "./tools/write";
import type { AssistantTool, ToolContext } from "./types";

/** Read tools, display tools, then write tools. */
export const ALL_TOOLS: AssistantTool[] = [
  ...readTools,
  showProductsTool,
  showCardsTool,
  calculateTool,
  rememberPreferenceTool,
  ...writeTools,
];

/**
 * Same rule as `requirePermission`: full access, or ANY of the tool's
 * permissions. A tool with no permissions is always available.
 */
export const toolsForUser = (
  perms: { permissions: string[]; fullAccess: boolean },
  tools: AssistantTool[] = ALL_TOOLS,
): AssistantTool[] =>
  tools.filter(
    (tool) =>
      perms.fullAccess ||
      tool.permissions.length === 0 ||
      tool.permissions.some((p) => perms.permissions.includes(p)),
  );

/**
 * The schema as the model sees it, without `pattern`: the patterns describe
 * real values, and the model holds placeholders. `executeTool` still checks
 * every one of them once the real values are back.
 */
const withoutPatterns = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutPatterns);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, nested]) => !(key === "pattern" && typeof nested === "string"))
      .map(([key, nested]) => [key, withoutPatterns(nested)]),
  );
};

export const toOpenAiTools = (tools: AssistantTool[]) =>
  tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: withoutPatterns(tool.schema) as Record<string, unknown>,
    },
  }));

// No coercion and no defaults: arguments must match the schema exactly.
const ajv = new Ajv({ allErrors: true });
const validators = new WeakMap<object, Ajv.ValidateFunction>();

const getValidator = (schema: object) => {
  let validate = validators.get(schema);
  if (!validate) {
    validate = ajv.compile(schema);
    validators.set(schema, validate);
  }
  return validate;
};

export type ToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: string };

export type PreparedCall =
  | { ok: true; tool: AssistantTool; args: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Parses and validates a call without running it, then runs the tool's own
 * `check`. A write that waits for the merchant's Yes goes through this first,
 * so a bad or incomplete call is caught (and asked about) before the card.
 */
export const prepareTool = (
  tools: AssistantTool[],
  name: string,
  rawArgs: string,
): PreparedCall => {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { ok: false, error: `Unknown tool: ${name}` };

  let args: unknown;
  try {
    args = rawArgs && rawArgs.trim() !== "" ? JSON.parse(rawArgs) : {};
  } catch {
    return { ok: false, error: "Tool arguments are not valid JSON" };
  }
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, error: "Tool arguments must be a JSON object" };
  }

  const validate = getValidator(tool.schema);
  if (!validate(args)) {
    return {
      ok: false,
      error: `Invalid arguments: ${ajv.errorsText(validate.errors)}`,
    };
  }
  try {
    tool.check?.(args);
  } catch (error) {
    if (error instanceof AdminApiError) return { ok: false, error: error.message };
    return { ok: false, error: "The tool failed unexpectedly" };
  }
  return { ok: true, tool, args: args as Record<string, unknown> };
};

/** Never throws. Failures come back as `{ ok: false, error }`. */
export const executeTool = async (
  tools: AssistantTool[],
  name: string,
  rawArgs: string,
  ctx: ToolContext,
): Promise<ToolResult> => {
  try {
    const prepared = prepareTool(tools, name, rawArgs);
    if (!prepared.ok) return prepared;

    const data = await prepared.tool.run(prepared.args, ctx);
    return { ok: true, data };
  } catch (error) {
    if (
      error instanceof AdminApiError ||
      error instanceof ForbiddenPathError ||
      error instanceof DisplayToolError
    ) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "The tool failed unexpectedly" };
  }
};
