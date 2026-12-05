// packages/core/src/interceptors/ai-sdk.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | Vercel AI SDK LanguageModel VCR wrapper

import type {
  CassetteInteractionUsageV1,
  CassetteToolCall,
  VCRController,
} from "../types.js";

export interface AISDKModelLike {
  provider?: string;
  modelId?: string;
  specificationVersion?: string;
  doGenerate: (options: Record<string, unknown>) => Promise<Record<string, unknown>>;
  doStream?: (
    options: Record<string, unknown>
  ) => Promise<{ stream: ReadableStream<unknown>; [key: string]: unknown }>;
  [key: string]: unknown;
}

function extractUsage(
  result: Record<string, unknown>
): CassetteInteractionUsageV1 | undefined {
  const usage = result.usage as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== "object") {
    return undefined;
  }
  const inputTokens =
    typeof usage.inputTokens === "number"
      ? usage.inputTokens
      : typeof usage.promptTokens === "number"
        ? usage.promptTokens
        : undefined;
  const outputTokens =
    typeof usage.outputTokens === "number"
      ? usage.outputTokens
      : typeof usage.completionTokens === "number"
        ? usage.completionTokens
        : undefined;
  const totalTokens =
    typeof usage.totalTokens === "number"
      ? usage.totalTokens
      : inputTokens !== undefined && outputTokens !== undefined
        ? inputTokens + outputTokens
        : undefined;
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

function extractToolCalls(
  result: Record<string, unknown>
): CassetteToolCall[] | undefined {
  if (Array.isArray(result.toolCalls)) {
    return result.toolCalls.map((tc) => {
      const item = tc as Record<string, unknown>;
      return {
        ...(typeof item.toolCallId === "string"
          ? { id: item.toolCallId }
          : typeof item.id === "string"
            ? { id: item.id }
            : {}),
        name: String(item.toolName ?? item.name ?? "unknown"),
        args: item.args ?? item.input ?? {},
      };
    });
  }
  if (Array.isArray(result.content)) {
    const calls: CassetteToolCall[] = [];
    for (const part of result.content) {
      if (
        typeof part === "object" &&
        part !== null &&
        (part as Record<string, unknown>).type === "tool-call"
      ) {
        const item = part as Record<string, unknown>;
        calls.push({
          ...(typeof item.toolCallId === "string" ? { id: item.toolCallId } : {}),
          name: String(item.toolName ?? item.name ?? "unknown"),
          args: item.args ?? item.input ?? {},
        });
      }
    }
    return calls.length > 0 ? calls : undefined;
  }
  return undefined;
}

export function wrapAISDKModel<T extends AISDKModelLike>(
  model: T,
  vcr: VCRController
): T {
  const provider = model.provider ?? "vercel-ai";
  const modelId = model.modelId ?? "unknown-model";
  const target = `ai-sdk://${provider}/${modelId}`;

  return new Proxy(model, {
    get(targetObj, prop, receiver) {
      if (prop === "doGenerate") {
        const orig = targetObj.doGenerate.bind(targetObj);
        return async (
          options: Record<string, unknown>
        ): Promise<Record<string, unknown>> => {
          const interaction = await vcr.interact({
            kind: "llm.chat",
            provider,
            request: {
              method: "doGenerate",
              target,
              body: options,
              sdk: {
                adapter: "vercel-ai",
                model: modelId,
                operation: "doGenerate",
              },
            },
            execute: async () => {
              const res = await orig(options);
              const text = typeof res.text === "string" ? res.text : undefined;
              const toolCalls = extractToolCalls(res);
              const finishReason =
                typeof res.finishReason === "string"
                  ? res.finishReason
                  : undefined;
              const usage = extractUsage(res);
              return {
                response: {
                  body: res,
                  sdk: {
                    ...(text !== undefined ? { text } : {}),
                    ...(toolCalls ? { toolCalls } : {}),
                    ...(finishReason !== undefined ? { finishReason } : {}),
                  },
                },
                ...(usage ? { usage } : {}),
              };
            },
          });

          if (
            interaction.response.body &&
            typeof interaction.response.body === "object"
          ) {
            return interaction.response.body as Record<string, unknown>;
          }
          return {
            text: interaction.response.sdk?.text ?? "",
            finishReason: interaction.response.sdk?.finishReason ?? "stop",
            ...(interaction.response.sdk?.toolCalls
              ? { toolCalls: interaction.response.sdk.toolCalls }
              : {}),
            ...(interaction.usage ? { usage: interaction.usage } : {}),
          };
        };
      }

      if (prop === "doStream" && typeof targetObj.doStream === "function") {
        const orig = targetObj.doStream.bind(targetObj);
        return async (
          options: Record<string, unknown>
        ): Promise<{ stream: ReadableStream<unknown>; [key: string]: unknown }> => {
          const interaction = await vcr.interact({
            kind: "llm.chat",
            provider,
            request: {
              method: "doStream",
              target,
              body: options,
              sdk: {
                adapter: "vercel-ai",
                model: modelId,
                operation: "doStream",
              },
            },
            execute: async () => {
              const res = await orig(options);
              const chunks: unknown[] = [];
              const reader = res.stream.getReader();
              while (true) {
                const { done, value } = await reader.read();
                if (done) {
                  break;
                }
                chunks.push(value);
              }
              let finishReason: string | undefined;
              let usage: CassetteInteractionUsageV1 | undefined;
              const textParts: string[] = [];
              for (const ch of chunks) {
                if (typeof ch === "object" && ch !== null) {
                  const rec = ch as Record<string, unknown>;
                  if (
                    rec.type === "text-delta" &&
                    typeof rec.textDelta === "string"
                  ) {
                    textParts.push(rec.textDelta);
                  } else if (
                    rec.type === "text-delta" &&
                    typeof rec.delta === "string"
                  ) {
                    textParts.push(rec.delta);
                  }
                  if (rec.type === "finish") {
                    if (typeof rec.finishReason === "string") {
                      finishReason = rec.finishReason;
                    }
                    usage = extractUsage(rec);
                  }
                }
              }
              const restMeta = { ...res };
              delete (restMeta as { stream?: unknown }).stream;
              return {
                response: {
                  body: restMeta,
                  sdk: {
                    ...(textParts.length > 0
                      ? { text: textParts.join("") }
                      : {}),
                    ...(finishReason !== undefined ? { finishReason } : {}),
                    chunks,
                  },
                },
                ...(usage ? { usage } : {}),
              };
            },
          });

          const chunks = Array.isArray(interaction.response.sdk?.chunks)
            ? interaction.response.sdk.chunks
            : [];
          const stream = new ReadableStream<unknown>({
            start(controller) {
              for (const chunk of chunks) {
                controller.enqueue(chunk);
              }
              controller.close();
            },
          });

          const meta =
            interaction.response.body &&
            typeof interaction.response.body === "object"
              ? (interaction.response.body as Record<string, unknown>)
              : {};

          return {
            ...meta,
            stream,
          };
        };
      }

      const value = Reflect.get(targetObj, prop, receiver);
      return typeof value === "function" ? value.bind(targetObj) : value;
    },
  });
}
