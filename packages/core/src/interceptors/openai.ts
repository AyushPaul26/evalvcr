// packages/core/src/interceptors/openai.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | OpenAI Chat Completions & Responses VCR wrapper

import type {
  CassetteInteractionUsageV1,
  CassetteToolCall,
  VCRController,
} from "../types.js";

export interface OpenAIClientLike {
  chat?: {
    completions: {
      create: (
        params: Record<string, unknown>,
        options?: unknown
      ) => Promise<Record<string, unknown>>;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  responses?: {
    create: (
      params: Record<string, unknown>,
      options?: unknown
    ) => Promise<Record<string, unknown>>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

function extractOpenAIUsage(
  resp: Record<string, unknown>
): CassetteInteractionUsageV1 | undefined {
  const usage = resp.usage as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== "object") {
    return undefined;
  }
  const inputTokens =
    typeof usage.prompt_tokens === "number"
      ? usage.prompt_tokens
      : typeof usage.input_tokens === "number"
        ? usage.input_tokens
        : undefined;
  const outputTokens =
    typeof usage.completion_tokens === "number"
      ? usage.completion_tokens
      : typeof usage.output_tokens === "number"
        ? usage.output_tokens
        : undefined;
  const totalTokens =
    typeof usage.total_tokens === "number"
      ? usage.total_tokens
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

function extractChatResponse(resp: Record<string, unknown>): {
  text?: string;
  toolCalls?: CassetteToolCall[];
  finishReason?: string;
} {
  const choices = Array.isArray(resp.choices) ? resp.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  if (!first) {
    return {};
  }
  const msg = first.message as Record<string, unknown> | undefined;
  const text =
    msg && typeof msg.content === "string" ? msg.content : undefined;
  const finishReason =
    typeof first.finish_reason === "string" ? first.finish_reason : undefined;
  const rawCalls = msg && Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  const toolCalls: CassetteToolCall[] = [];
  for (const tc of rawCalls) {
    if (typeof tc !== "object" || tc === null) {
      continue;
    }
    const rec = tc as Record<string, unknown>;
    const fn = rec.function as Record<string, unknown> | undefined;
    let parsedArgs: unknown = fn?.arguments ?? {};
    if (typeof parsedArgs === "string") {
      try {
        parsedArgs = JSON.parse(parsedArgs);
      } catch {
        // Keep raw string if non-JSON
      }
    }
    toolCalls.push({
      ...(typeof rec.id === "string" ? { id: rec.id } : {}),
      name: String(fn?.name ?? rec.name ?? "unknown"),
      args: parsedArgs,
    });
  }
  return {
    ...(text !== undefined ? { text } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(finishReason !== undefined ? { finishReason } : {}),
  };
}

export function wrapOpenAI<T extends OpenAIClientLike>(
  client: T,
  vcr: VCRController
): T {
  const wrappedChat = client.chat
    ? new Proxy(client.chat, {
        get(chatTarget, chatProp, chatReceiver) {
          if (chatProp === "completions" && chatTarget.completions) {
            return new Proxy(chatTarget.completions, {
              get(compTarget, compProp, compReceiver) {
                if (compProp === "create") {
                  const orig = compTarget.create.bind(compTarget);
                  return async (
                    params: Record<string, unknown>,
                    options?: unknown
                  ): Promise<Record<string, unknown>> => {
                    const model =
                      typeof params.model === "string" ? params.model : "gpt";
                    const interaction = await vcr.interact({
                      kind: "llm.chat",
                      provider: "openai",
                      request: {
                        method: "POST",
                        target: "https://api.openai.com/v1/chat/completions",
                        body: params,
                        sdk: {
                          adapter: "openai",
                          model,
                          operation: "chat.completions.create",
                        },
                      },
                      execute: async () => {
                        const res = await orig(params, options);
                        const sdkInfo = extractChatResponse(res);
                        const usage = extractOpenAIUsage(res);
                        return {
                          response: {
                            body: res,
                            sdk: sdkInfo,
                          },
                          ...(usage ? { usage } : {}),
                        };
                      },
                    });

                    if (
                      interaction.response.body &&
                      typeof interaction.response.body === "object"
                    ) {
                      return interaction.response.body as Record<
                        string,
                        unknown
                      >;
                    }
                    return {
                      id: "chatcmpl_replay",
                      object: "chat.completion",
                      model,
                      choices: [
                        {
                          index: 0,
                          message: {
                            role: "assistant",
                            content: interaction.response.sdk?.text ?? "",
                          },
                          finish_reason:
                            interaction.response.sdk?.finishReason ?? "stop",
                        },
                      ],
                    };
                  };
                }
                const val = Reflect.get(compTarget, compProp, compReceiver);
                return typeof val === "function" ? val.bind(compTarget) : val;
              },
            });
          }
          const val = Reflect.get(chatTarget, chatProp, chatReceiver);
          return typeof val === "function" ? val.bind(chatTarget) : val;
        },
      })
    : undefined;

  const wrappedResponses = client.responses
    ? new Proxy(client.responses, {
        get(respTarget, respProp, respReceiver) {
          if (respProp === "create") {
            const orig = respTarget.create.bind(respTarget);
            return async (
              params: Record<string, unknown>,
              options?: unknown
            ): Promise<Record<string, unknown>> => {
              const model =
                typeof params.model === "string" ? params.model : "gpt";
              const interaction = await vcr.interact({
                kind: "llm.responses",
                provider: "openai",
                request: {
                  method: "POST",
                  target: "https://api.openai.com/v1/responses",
                  body: params,
                  sdk: {
                    adapter: "openai",
                    model,
                    operation: "responses.create",
                  },
                },
                execute: async () => {
                  const res = await orig(params, options);
                  const text =
                    typeof res.output_text === "string"
                      ? res.output_text
                      : undefined;
                  const usage = extractOpenAIUsage(res);
                  return {
                    response: {
                      body: res,
                      sdk: {
                        ...(text !== undefined ? { text } : {}),
                        ...(typeof res.status === "string"
                          ? { finishReason: res.status }
                          : {}),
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
                id: "resp_replay",
                object: "response",
                model,
                output_text: interaction.response.sdk?.text ?? "",
              };
            };
          }
          const val = Reflect.get(respTarget, respProp, respReceiver);
          return typeof val === "function" ? val.bind(respTarget) : val;
        },
      })
    : undefined;

  return new Proxy(client, {
    get(targetObj, prop, receiver) {
      if (prop === "chat" && wrappedChat) {
        return wrappedChat;
      }
      if (prop === "responses" && wrappedResponses) {
        return wrappedResponses;
      }
      const value = Reflect.get(targetObj, prop, receiver);
      return typeof value === "function" ? value.bind(targetObj) : value;
    },
  });
}
