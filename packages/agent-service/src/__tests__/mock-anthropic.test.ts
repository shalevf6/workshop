import { describe, it, expect } from "vitest";
import { MockAnthropic } from "../services/mock-anthropic.js";
import { parseAndValidateIcon } from "../services/icon-generator.js";
import { CopilotService } from "../services/copilot-service.js";
import type { AgentConfig } from "../types.js";

function makeAgent(id: string, name: string): AgentConfig {
  return {
    id,
    name,
    model: "claude-sonnet-4-20250514",
    maxTokens: 1024,
    temperature: 0.7,
    systemPrompt: `You are ${name}.`,
    avatar: { emoji: "🤖", color: "#000" },
  };
}

async function collectStream(stream: any): Promise<{ text: string; final: any }> {
  let text = "";
  for await (const ev of stream) {
    if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
      text += ev.delta.text;
    }
  }
  const final = await stream.finalMessage();
  return { text, final };
}

describe("MockAnthropic.messages.create — call-site detection", () => {
  const mock = new MockAnthropic();

  it("returns a valid icon line for the icon prompt", async () => {
    const resp = await mock.messages.create({
      messages: [{ role: "user", content: "Pick a single icon that represents this conversation's topic.\nReply with EXACTLY one line..." }],
    });
    const text = resp.content[0].type === "text" ? resp.content[0].text : "";
    expect(parseAndValidateIcon(text)).not.toBeNull();
  });

  it("returns a short title (3-6 words) for the title prompt", async () => {
    const resp = await mock.messages.create({
      messages: [{ role: "user", content: "Generate a 3-6 word title for this conversation. Reply with ONLY the title..." }],
    });
    const text = resp.content[0].type === "text" ? resp.content[0].text : "";
    const words = text.trim().split(/\s+/);
    expect(words.length).toBeGreaterThanOrEqual(3);
    expect(words.length).toBeLessThanOrEqual(6);
  });

  it("returns a description for the file-summary prompt", async () => {
    const resp = await mock.messages.create({
      messages: [{ role: "user", content: "Summarize this file in 1-2 sentences. File name: notes.txt\n\nContent:\nhello" }],
    });
    const text = resp.content[0].type === "text" ? resp.content[0].text : "";
    expect(text.length).toBeGreaterThan(0);
  });

  it("returns a summary for the manual-summary prompt", async () => {
    const resp = await mock.messages.create({
      messages: [{ role: "user", content: "Provide a brief summary.\n\nConversation:\nuser: hi\nassistant: hello" }],
    });
    const text = resp.content[0].type === "text" ? resp.content[0].text : "";
    expect(text.length).toBeGreaterThan(0);
  });

  it("returns generic text for an unrecognized create prompt", async () => {
    const resp = await mock.messages.create({
      messages: [{ role: "user", content: "Something completely unrelated." }],
    });
    expect(resp.stop_reason).toBe("end_turn");
    expect(resp.content[0].type).toBe("text");
    expect((resp.content[0] as any).text.length).toBeGreaterThan(0);
  });
});

describe("MockAnthropic.messages.stream — default persona chat", () => {
  const mock = new MockAnthropic();

  it("yields text deltas and a finalMessage with end_turn", async () => {
    const stream = mock.messages.stream({
      system: "You are a helpful assistant.",
      messages: [{ role: "user", content: "Hello there" }],
    });
    const { text, final } = await collectStream(stream);
    expect(text.length).toBeGreaterThan(0);
    expect(final.stop_reason).toBe("end_turn");
    expect(final.content[0].type).toBe("text");
  });
});

describe("MockAnthropic.messages.stream — copilot", () => {
  const mock = new MockAnthropic();

  it("emits a parseable agent-config block", async () => {
    const stream = mock.messages.stream({
      system: "You are an Agent Copilot that helps users create and edit AI agent configurations.",
      messages: [{ role: "user", content: "Make me a pirate agent" }],
    });
    const { text, final } = await collectStream(stream);
    expect(final.stop_reason).toBe("end_turn");
    const extracted = new CopilotService(new Map(), []).extractAgentConfig(text);
    expect(extracted).not.toBeNull();
    expect(extracted!.name.length).toBeGreaterThan(0);
    expect(extracted!.systemPrompt.length).toBeGreaterThan(0);
  });
});

describe("MockAnthropic.messages.stream — router (Auto mode)", () => {
  const routerTools = [{ name: "assign_agent" }, { name: "search_files" }];

  it("emits an assign_agent tool_use with a valid injected agent id", async () => {
    const agents = new Map<string, AgentConfig>();
    agents.set("router", makeAgent("router", "Auto"));
    agents.set("support-bot", makeAgent("support-bot", "Support Bot"));
    agents.set("weather-agent", makeAgent("weather-agent", "Weather Agent"));
    const mock = new MockAnthropic({ agents });

    const stream = mock.messages.stream({
      system: "You are the Auto router.",
      tools: routerTools,
      messages: [{ role: "user", content: "What is the weather like in Paris?" }],
    });
    const { final } = await collectStream(stream);
    expect(final.stop_reason).toBe("tool_use");
    const tu = final.content.find((b: any) => b.type === "tool_use");
    expect(tu).toBeTruthy();
    expect(tu.name).toBe("assign_agent");
    expect(tu.input.agent_id).toBe("weather-agent"); // keyword match, not first candidate
    expect(typeof tu.input.reason).toBe("string");
    expect(tu.input.reason.length).toBeGreaterThan(0);
  });

  it("falls back to the first non-router specialist when no keyword matches", async () => {
    const agents = new Map<string, AgentConfig>();
    agents.set("router", makeAgent("router", "Auto"));
    agents.set("support-bot", makeAgent("support-bot", "Support Bot"));
    agents.set("weather-agent", makeAgent("weather-agent", "Weather Agent"));
    const mock = new MockAnthropic({ agents });

    const stream = mock.messages.stream({
      system: "You are the Auto router.",
      tools: routerTools,
      messages: [{ role: "user", content: "qwerty asdf zxcv" }],
    });
    const { final } = await collectStream(stream);
    expect(final.stop_reason).toBe("tool_use");
    const tu = final.content.find((b: any) => b.type === "tool_use");
    expect(tu.input.agent_id).toBe("support-bot"); // first non-router
  });

  it("falls back to a plain-text reply when no specialists exist", async () => {
    const agents = new Map<string, AgentConfig>();
    agents.set("router", makeAgent("router", "Auto"));
    const mock = new MockAnthropic({ agents });

    const stream = mock.messages.stream({
      system: "You are the Auto router.",
      tools: routerTools,
      messages: [{ role: "user", content: "What is the weather?" }],
    });
    const { text, final } = await collectStream(stream);
    expect(final.stop_reason).toBe("end_turn");
    expect(final.content.some((b: any) => b.type === "tool_use")).toBe(false);
    expect(text.length).toBeGreaterThan(0);
  });
});
