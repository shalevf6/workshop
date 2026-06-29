import type { AgentConfig } from "../types.js";

/**
 * A drop-in stand-in for the Anthropic SDK client used by this app.
 *
 * On the `develop-mock` branch the app runs with NO model credential: every
 * LLM call is served by this mock instead of Bedrock/Anthropic. It mimics only
 * the surface the app actually consumes:
 *   - `messages.create(params)` → `{ content: [{type:'text', text}], stop_reason, usage }`
 *   - `messages.stream(params)` → async-iterable of `content_block_delta` events
 *     plus `finalMessage()` (used by the conversations route's tool loop).
 *
 * Responses are chosen deterministically by inspecting the request, so every
 * flow keeps working end-to-end (chat, copilot agent-creation, title, summary,
 * file description, conversation icon, and Auto-mode routing).
 */

// ---- request text extraction -------------------------------------------------

function blockText(block: unknown): string {
  if (typeof block === "string") return block;
  if (block && typeof block === "object") {
    const b = block as Record<string, unknown>;
    if (b.type === "text" && typeof b.text === "string") return b.text;
    if (b.type === "tool_result" && typeof b.content === "string") return b.content;
  }
  return "";
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(blockText).join(" ");
  return "";
}

function allUserText(params: any): string {
  const msgs = Array.isArray(params?.messages) ? params.messages : [];
  return msgs
    .filter((m: any) => m?.role === "user")
    .map((m: any) => messageText(m.content))
    .join("\n");
}

function lastUserText(params: any): string {
  const msgs = Array.isArray(params?.messages) ? params.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i]?.role === "user") return messageText(msgs[i].content);
  }
  return "";
}

// ---- canned content ----------------------------------------------------------

const COPILOT_REPLY = `Here's a draft agent configuration based on what you described:

\`\`\`agent-config
{
  "name": "Mock Assistant",
  "systemPrompt": "You are a helpful assistant created in the workshop mock environment. Answer the user's questions clearly and concisely, and stay friendly.",
  "model": "claude-sonnet-4-20250514",
  "maxTokens": 1024,
  "temperature": 0.7
}
\`\`\`

Let me know if you'd like to change anything!`;

const DEFAULT_CHAT_REPLY =
  "Hello! This is a mock response from your agent. The real model isn't being called in this workshop environment, but the rest of the app works end to end.";

function createText(params: any): string {
  const text = allUserText(params);
  if (text.includes("Pick a single icon")) return "emoji:💬";
  if (text.includes("Generate a 3-6 word title")) return "Mock Conversation Thread";
  if (text.includes("Summarize this file"))
    return "This file contains sample workshop content. It's provided for demonstration in the mock environment.";
  if (text.includes("Conversation:"))
    return "The user and the assistant exchanged a few messages in this mock session.";
  return "This is a mock response.";
}

// ---- streaming helpers -------------------------------------------------------

function chunkText(text: string): string[] {
  const words = text.split(" ");
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 6) {
    const slice = words.slice(i, i + 6).join(" ");
    chunks.push(i + 6 < words.length ? slice + " " : slice);
  }
  return chunks.length ? chunks : [text];
}

function makeTextStream(text: string) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunkText(text)) {
        yield { type: "content_block_delta", delta: { type: "text_delta", text: chunk } };
      }
      yield { type: "message_stop" };
    },
    async finalMessage() {
      return {
        content: [{ type: "text", text }],
        stop_reason: "end_turn",
        usage: { input_tokens: 0, output_tokens: 1 },
      };
    },
  };
}

function makeToolUseStream(agentId: string, reason: string) {
  return {
    async *[Symbol.asyncIterator]() {
      yield { type: "message_stop" };
    },
    async finalMessage() {
      return {
        content: [
          {
            type: "tool_use",
            id: "mock_assign_1",
            name: "assign_agent",
            input: { agent_id: agentId, reason },
          },
        ],
        stop_reason: "tool_use",
        usage: { input_tokens: 0, output_tokens: 1 },
      };
    },
  };
}

// ---- the mock client ---------------------------------------------------------

const ROUTER_STOPWORDS = new Set(["agent", "bot", "auto", "mode", "assistant", "router"]);

export class MockAnthropic {
  private agents?: Map<string, AgentConfig>;

  constructor(opts?: { agents?: Map<string, AgentConfig> }) {
    this.agents = opts?.agents;
  }

  messages = {
    create: async (params: any) => ({
      content: [{ type: "text", text: createText(params) }],
      stop_reason: "end_turn",
      usage: { input_tokens: 0, output_tokens: 1 },
    }),
    stream: (params: any) => this.streamResponse(params),
  };

  private streamResponse(params: any) {
    const system = typeof params?.system === "string" ? params.system : "";
    const tools = Array.isArray(params?.tools) ? params.tools : [];
    const isRouter = tools.some((t: any) => t?.name === "assign_agent");

    if (isRouter) {
      const target = this.pickRouterTarget(lastUserText(params));
      if (target) return makeToolUseStream(target.id, target.reason);
      // No specialist to route to — fall through to a plain reply.
    }

    if (system.includes("Agent Copilot")) return makeTextStream(COPILOT_REPLY);
    return makeTextStream(DEFAULT_CHAT_REPLY);
  }

  /**
   * Deterministic stand-in for the router's routing decision. Picks a real,
   * existing specialist id (never the router itself). Tries a keyword match of
   * the user's message against each candidate's id/name tokens; otherwise uses
   * the first specialist. Returns null when no specialist exists.
   */
  private pickRouterTarget(userText: string): { id: string; reason: string } | null {
    if (!this.agents) return null;
    const candidates = [...this.agents.values()].filter((a) => a.id !== "router");
    if (candidates.length === 0) return null;

    const lower = userText.toLowerCase();
    for (const cand of candidates) {
      const tokens = [...cand.id.split(/[^a-z0-9]+/i), ...cand.name.split(/\s+/)]
        .map((t) => t.toLowerCase())
        .filter((t) => t.length >= 4 && !ROUTER_STOPWORDS.has(t));
      const hit = tokens.find((t) => lower.includes(t));
      if (hit) return { id: cand.id, reason: `you asked about ${hit}` };
    }

    const first = candidates[0];
    return { id: first.id, reason: `routing you to ${first.name}` };
  }
}
