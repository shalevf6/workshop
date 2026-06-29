import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadAgents, saveAgent, deleteAgent } from "../services/agent-loader.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

describe("loadAgents", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agents-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true });
  });

  it("loads a valid agent config from a markdown file", () => {
    const md = `---
name: Test Bot
model: global.anthropic.claude-sonnet-4-6
maxTokens: 512
temperature: 0.5
---

You are a test bot.`;
    fs.writeFileSync(path.join(tmpDir, "test-bot.md"), md);
    const agents = loadAgents(tmpDir);
    expect(agents.size).toBe(1);
    const agent = agents.get("test-bot");
    expect(agent).toBeDefined();
    expect(agent!.id).toBe("test-bot");
    expect(agent!.name).toBe("Test Bot");
    expect(agent!.model).toBe("global.anthropic.claude-sonnet-4-6");
    expect(agent!.maxTokens).toBe(512);
    expect(agent!.temperature).toBe(0.5);
    expect(agent!.systemPrompt).toBe("You are a test bot.");
    expect(agent!.topicBoundaries).toBeUndefined();
  });

  it("applies default values for optional fields", () => {
    const md = `---
name: Minimal Bot
model: us.anthropic.claude-haiku-4-5-20251001-v1:0
---

Hello.`;
    fs.writeFileSync(path.join(tmpDir, "minimal.md"), md);
    const agents = loadAgents(tmpDir);
    const agent = agents.get("minimal")!;
    expect(agent.maxTokens).toBe(1024);
    expect(agent.temperature).toBe(1.0);
  });

  it("parses topicBoundaries when present", () => {
    const md = `---
name: Guarded Bot
model: global.anthropic.claude-sonnet-4-6
topicBoundaries:
  allowed:
    - "coding"
  blocked:
    - "politics"
  boundaryMessage: "Stay on topic."
---

You are guarded.`;
    fs.writeFileSync(path.join(tmpDir, "guarded.md"), md);
    const agents = loadAgents(tmpDir);
    const agent = agents.get("guarded")!;
    expect(agent.topicBoundaries).toEqual({
      allowed: ["coding"],
      blocked: ["politics"],
      boundaryMessage: "Stay on topic.",
    });
  });

  it("skips files missing required 'name' field", () => {
    const md = `---
model: global.anthropic.claude-sonnet-4-6
---

No name.`;
    fs.writeFileSync(path.join(tmpDir, "bad.md"), md);
    const agents = loadAgents(tmpDir);
    expect(agents.size).toBe(0);
  });

  it("skips files missing required 'model' field", () => {
    const md = `---
name: No Model Bot
---

No model.`;
    fs.writeFileSync(path.join(tmpDir, "bad.md"), md);
    const agents = loadAgents(tmpDir);
    expect(agents.size).toBe(0);
  });

  it("returns empty map when directory is missing", () => {
    const agents = loadAgents("/nonexistent/path/agents");
    expect(agents.size).toBe(0);
  });

  it("returns empty map when directory is empty", () => {
    const agents = loadAgents(tmpDir);
    expect(agents.size).toBe(0);
  });

  it("only reads .md files", () => {
    fs.writeFileSync(path.join(tmpDir, "readme.txt"), "not an agent");
    const md = `---
name: Real Agent
model: global.anthropic.claude-sonnet-4-6
---

Real.`;
    fs.writeFileSync(path.join(tmpDir, "real.md"), md);
    const agents = loadAgents(tmpDir);
    expect(agents.size).toBe(1);
    expect(agents.has("real")).toBe(true);
  });

  it("parses avatar when present", () => {
    const md = `---
name: Custom Bot
model: global.anthropic.claude-sonnet-4-6
avatar:
  emoji: "🎨"
  color: "#fd79a8"
---

Custom bot.`;
    fs.writeFileSync(path.join(tmpDir, "custom.md"), md);
    const agents = loadAgents(tmpDir);
    const agent = agents.get("custom")!;
    expect(agent.avatar).toEqual({ emoji: "🎨", color: "#fd79a8" });
  });

  it("applies default avatar when not specified", () => {
    const md = `---
name: No Avatar Bot
model: global.anthropic.claude-sonnet-4-6
---

No avatar.`;
    fs.writeFileSync(path.join(tmpDir, "no-avatar.md"), md);
    const agents = loadAgents(tmpDir);
    const agent = agents.get("no-avatar")!;
    expect(agent.avatar).toEqual({ emoji: "🤖", color: "#6c5ce7" });
  });

  it("saveAgent writes a valid markdown file that loadAgents can read back", () => {
    saveAgent(tmpDir, "my-bot", {
      id: "my-bot",
      name: "My Bot",
      model: "global.anthropic.claude-sonnet-4-6",
      maxTokens: 512,
      temperature: 0.5,
      systemPrompt: "You are my bot.",
      avatar: { emoji: "🎯", color: "#00b894" },
    });
    expect(fs.existsSync(path.join(tmpDir, "my-bot.md"))).toBe(true);
    const agents = loadAgents(tmpDir);
    const agent = agents.get("my-bot")!;
    expect(agent.name).toBe("My Bot");
    expect(agent.model).toBe("global.anthropic.claude-sonnet-4-6");
    expect(agent.maxTokens).toBe(512);
    expect(agent.temperature).toBe(0.5);
    expect(agent.systemPrompt).toBe("You are my bot.");
    expect(agent.avatar).toEqual({ emoji: "🎯", color: "#00b894" });
  });

  it("saveAgent writes topicBoundaries when present", () => {
    saveAgent(tmpDir, "guarded", {
      id: "guarded",
      name: "Guarded",
      model: "global.anthropic.claude-sonnet-4-6",
      maxTokens: 1024,
      temperature: 0.7,
      systemPrompt: "Guarded bot.",
      avatar: { emoji: "🛡️", color: "#6c5ce7" },
      topicBoundaries: {
        allowed: ["coding"],
        blocked: ["politics"],
        boundaryMessage: "Stay on topic.",
      },
    });
    const agents = loadAgents(tmpDir);
    const agent = agents.get("guarded")!;
    expect(agent.topicBoundaries).toEqual({
      allowed: ["coding"],
      blocked: ["politics"],
      boundaryMessage: "Stay on topic.",
    });
  });

  it("saveAgent overwrites an existing file", () => {
    saveAgent(tmpDir, "bot", {
      id: "bot", name: "Original", model: "global.anthropic.claude-sonnet-4-6",
      maxTokens: 1024, temperature: 0.7, systemPrompt: "Original prompt.",
      avatar: { emoji: "🤖", color: "#6c5ce7" },
    });
    saveAgent(tmpDir, "bot", {
      id: "bot", name: "Updated", model: "global.anthropic.claude-sonnet-4-6",
      maxTokens: 2048, temperature: 0.9, systemPrompt: "Updated prompt.",
      avatar: { emoji: "🎨", color: "#fd79a8" },
    });
    const agents = loadAgents(tmpDir);
    expect(agents.size).toBe(1);
    const agent = agents.get("bot")!;
    expect(agent.name).toBe("Updated");
    expect(agent.maxTokens).toBe(2048);
    expect(agent.systemPrompt).toBe("Updated prompt.");
  });

  it("deleteAgent removes the file", () => {
    saveAgent(tmpDir, "doomed", {
      id: "doomed", name: "Doomed", model: "global.anthropic.claude-sonnet-4-6",
      maxTokens: 1024, temperature: 0.7, systemPrompt: "Gone soon.",
      avatar: { emoji: "💀", color: "#636e72" },
    });
    expect(fs.existsSync(path.join(tmpDir, "doomed.md"))).toBe(true);
    deleteAgent(tmpDir, "doomed");
    expect(fs.existsSync(path.join(tmpDir, "doomed.md"))).toBe(false);
  });

  it("deleteAgent throws when file does not exist", () => {
    expect(() => deleteAgent(tmpDir, "nonexistent")).toThrow();
  });

  it("parses summaryInstruction from frontmatter", () => {
    const md = `---
name: Test Agent
model: global.anthropic.claude-sonnet-4-6
summaryInstruction: "Focus on action items and decisions."
---
You are a test agent.`;
    fs.writeFileSync(path.join(tmpDir, "test-summary.md"), md);

    const agents = loadAgents(tmpDir);
    const agent = agents.get("test-summary");
    expect(agent).toBeDefined();
    expect(agent!.summaryInstruction).toBe("Focus on action items and decisions.");
  });

  it("summaryInstruction is undefined when not in frontmatter", () => {
    const md = `---
name: Plain Agent
model: global.anthropic.claude-sonnet-4-6
---
You are a plain agent.`;
    fs.writeFileSync(path.join(tmpDir, "test-plain.md"), md);

    const agents = loadAgents(tmpDir);
    const agent = agents.get("test-plain");
    expect(agent).toBeDefined();
    expect(agent!.summaryInstruction).toBeUndefined();
  });

  it("parses delegates field from frontmatter", () => {
    const md = `---
name: Main Agent
model: global.anthropic.claude-sonnet-4-6
delegates:
  - schedule-agent
  - weather-agent
---
You are a main agent.`;

    fs.writeFileSync(path.join(tmpDir, "main-agent.md"), md);
    const agents = loadAgents(tmpDir);
    const agent = agents.get("main-agent")!;
    expect(agent.delegates).toEqual(["schedule-agent", "weather-agent"]);
  });

  it("saves delegates field in frontmatter", () => {
    const config: typeof import("../services/agent-loader").AgentConfig = {
      id: "main-agent",
      name: "Main Agent",
      model: "global.anthropic.claude-sonnet-4-6",
      maxTokens: 1024,
      temperature: 0.7,
      systemPrompt: "You are a main agent.",
      avatar: { emoji: "🤖", color: "#6c5ce7" },
      delegates: ["schedule-agent", "weather-agent"],
    };
    saveAgent(tmpDir, "main-agent", config);
    const agents = loadAgents(tmpDir);
    expect(agents.get("main-agent")!.delegates).toEqual(["schedule-agent", "weather-agent"]);
  });
});
