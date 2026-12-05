// packages/core/src/interceptors/anthropic.ts
// language: TypeScript | runtime: Node >= 20 (ESM) | Anthropic SDK & Claude Agent SDK VCR wrappers

import type {
  CassetteInteractionUsageV1,
  CassetteToolCall,
  VCRController,
} from "../types.js";

export interface AnthropicClientLike {
  messages: {
    create: (
      params: Record<string, unknown>,
      options?: unknown
    ) => Promise<Record<string, unknown>>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ClaudeAgentRunnerLike {
  query: (
    params: Record<string, unknown>
  ) => AsyncIterable<Record<string, unknown>>;
  [key: string]: unknown;
}

function extractAnthropicUsage(
  resp: Record<string, unknown>
): CassetteInteractionUsageV1 | undefined {
  const usage = resp.usage as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== "object") {
    return undefined;
  }
  const inputTokens =
    typeof usage.input_tokens === "number" ? usage.input_tokens : undefined;
  const outputTokens =
    typeof usage.output_tokens === "number" ? usage.output_tokens : undefined;
  const totalTokens =
    inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : undefined;
  if (inputTokens === undefined && outputTokens === undefined) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

function extractAnthropicContent(resp: Record<string, unknown>): {
  text?: string;
  toolCalls?: CassetteToolCall[];
} {
  if (!Array.isArray(resp.content)) {
    return {};
  }
  const texts: string[] = [];
  const toolCalls: CassetteToolCall[] = [];
  for (const block of resp.content) {
    if (typeof block !== "object" || block === null) {
      continue;
    }
    const item = block as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") {
      texts.push(item.text);
    } else if (item.type === "tool_use") {
      toolCalls.push({
        ...(typeof item.id === "string" ? { id: item.id } : {}),
        name: String(item.name ?? "unknown"),
        args: item.input ?? {},
      });
    }
  }
  return {
    ...(texts.length > 0 ? { text: texts.join("") } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
  };
}

export function wrapAnthropic<T extends AnthropicClientLike>(
  client: T,
  vcr: VCRController
): T {
  const wrappedMessages = new Proxy(client.messages, {
    get(targetObj, prop, receiver) {
      if (prop === "create") {
        const orig = targetObj.create.bind(targetObj);
        return async (
          params: Record<string, unknown>,
          options?: unknown
        ): Promise<Record<string, unknown>> => {
          const model =
            typeof params.model === "string" ? params.model : "claude";
          const interaction = await vcr.interact({
            kind: "llm.chat",
            provider: "anthropic",
            request: {
              method: "POST",
              target: "https://api.anthropic.com/v1/messages",
              body: params,
              sdk: {
                adapter: "anthropic",
                model,
                operation: "messages.create",
              },
            },
            execute: async () => {
              const res = await orig(params, options);
              const extracted = extractAnthropicContent(res);
              const usage = extractAnthropicUsage(res);
              const finishReason =
                typeof res.stop_reason === "string"
                  ? res.stop_reason
                  : undefined;
              return {
                response: {
                  body: res,
                  sdk: {
                    ...extracted,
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
            id: "msg_replay",
            type: "message",
            role: "assistant",
            model,
            content: [
              {
                type: "text",
                text: interaction.response.sdk?.text ?? "",
              },
            ],
            stop_reason: interaction.response.sdk?.finishReason ?? "end_turn",
          };
        };
      }
      const value = Reflect.get(targetObj, prop, receiver);
      return typeof value === "function" ? value.bind(targetObj) : value;
    },
  });

  return new Proxy(client, {
    get(targetObj, prop, receiver) {
      if (prop === "messages") {
        return wrappedMessages;
      }
      const value = Reflect.get(targetObj, prop, receiver);
      return typeof value === "function" ? value.bind(targetObj) : value;
    },
  });
}

export function wrapClaudeAgent<T extends ClaudeAgentRunnerLike>(
  runner: T,
  vcr: VCRController
): T {
  return new Proxy(runner, {
    get(targetObj, prop, receiver) {
      if (prop === "query") {
        const orig = targetObj.query.bind(targetObj);
        return async function* (
          params: Record<string, unknown>
        ): AsyncIterable<Record<string, unknown>> {
          const model =
            typeof params.model === "string" ? params.model : "claude-agent";
          const interaction = await vcr.interact({
            kind: "agent.turn",
            provider: "claude-agent",
            request: {
              method: "query",
              target: "claude-agent://query",
              body: params,
              sdk: {
                adapter: "claude-agent",
                model,
                operation: "query",
              },
            },
            execute: async () => {
              const events: Array<Record<string, unknown>> = [];
              let finalText: string | undefined;
              for await (const ev of orig(params)) {
                events.push(ev);
                if (typeof ev.result === "string") {
                  finalText = ev.result;
                } else if (
                  ev.type === "text" &&
                  typeof ev.text === "string"
                ) {
                  finalText = (finalText ?? "") + ev.text;
                }
              }
              return {
                response: {
                  body: events,
                  sdk: {
                    ...(finalText !== undefined ? { text: finalText } : {}),
                    chunks: events,
                  },
                },
              };
            },
          });

          const events = Array.isArray(interaction.response.sdk?.chunks)
            ? (interaction.response.sdk.chunks as Array<Record<string, unknown>>)
            : Array.isArray(interaction.response.body)
              ? (interaction.response.body as Array<Record<string, unknown>>)
              : [];
          for (const ev of events) {
            yield ev;
          }
        };
      }
      const value = Reflect.get(targetObj, prop, receiver);
      return typeof value === "function" ? value.bind(targetObj) : value;
    },
  });
}
