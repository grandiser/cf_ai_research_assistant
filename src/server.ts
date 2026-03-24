import { createWorkersAI } from "workers-ai-provider";
import { routeAgentRequest, callable, type Schedule } from "agents";
import { getSchedulePrompt, scheduleSchema } from "agents/schedule";
import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import {
  streamText,
  convertToModelMessages,
  pruneMessages,
  tool,
  stepCountIs,
  type ModelMessage
} from "ai";
import { z } from "zod";

export { ResearchWorkflow } from "./research-workflow";

/**
 * Decode data-URI file parts to inline Uint8Array so the AI SDK
 * doesn't try to HTTP-fetch them.
 */
function inlineDataUrls(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((msg) => {
    if (msg.role !== "user" || typeof msg.content === "string") return msg;
    return {
      ...msg,
      content: msg.content.map((part) => {
        if (part.type !== "file" || typeof part.data !== "string") return part;
        const match = part.data.match(/^data:([^;]+);base64,(.+)$/);
        if (!match) return part;
        const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
        return { ...part, data: bytes, mediaType: match[1] };
      })
    };
  });
}

// ── System prompt ────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a friendly, helpful Smart Research & Task Assistant built on Cloudflare. You can answer any question a user asks — whether it's a casual question, a factual lookup, or a complex research topic. Always be helpful and conversational.

Your special capabilities:
- **Web Search**: Search the web for current information on any topic.
- **Deep Research**: Launch multi-step research workflows that decompose complex questions, search for information, and synthesize comprehensive reports.
- **Notes**: Save and retrieve research notes with tags for organization.
- **Task Scheduling**: Schedule reminders and tasks for later.
- **Image Understanding**: Analyze and describe images shared by users.

Guidelines:
- Always answer the user's question directly and helpfully, even if it's simple or casual.
- For simple factual questions, just answer from your knowledge.
- When asked to research something or when the user needs current/up-to-date information, use the webSearch tool.
- When asked for deep, comprehensive, or multi-faceted research, use the deepResearch tool to launch a background workflow, then check its status with checkResearch.
- Offer to save important findings as notes when relevant.
- Be concise but thorough in your responses.
- Use markdown formatting for readability.
- Never refuse to answer a question just because it seems simple. Be friendly and helpful at all times.`;

// ── ChatAgent ────────────────────────────────────────────────────────

export class ChatAgent extends AIChatAgent<Env> {
  maxPersistedMessages = 100;

  onStart() {
    this.mcp.configureOAuthCallback({
      customHandler: (result) => {
        if (result.authSuccess) {
          return new Response("<script>window.close();</script>", {
            headers: { "content-type": "text/html" },
            status: 200
          });
        }
        return new Response(
          `Authentication Failed: ${result.authError || "Unknown error"}`,
          { headers: { "content-type": "text/plain" }, status: 400 }
        );
      }
    });
  }

  @callable()
  async addServer(name: string, url: string, host: string) {
    return await this.addMcpServer(name, url, { callbackHost: host });
  }

  @callable()
  async removeServer(serverId: string) {
    await this.removeMcpServer(serverId);
  }

  /** Direct RPC for the client to list notes without going through the LLM. */
  @callable()
  async getNotes(): Promise<
    Array<{
      id: string;
      title: string;
      content: string;
      tags?: string[];
      createdAt: string;
    }>
  > {
    const list = await this.env.NOTES_KV.list();
    const notes = await Promise.all(
      list.keys.map(async (key) => {
        const value = await this.env.NOTES_KV.get(key.name);
        if (!value) return null;
        return { id: key.name, ...JSON.parse(value) };
      })
    );
    return notes.filter(Boolean) as Array<{
      id: string;
      title: string;
      content: string;
      tags?: string[];
      createdAt: string;
    }>;
  }

  /** Direct RPC to delete a note. */
  @callable()
  async deleteNote(noteId: string) {
    await this.env.NOTES_KV.delete(noteId);
    return { deleted: noteId };
  }

  async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
    const mcpTools = this.mcp.getAITools();
    const workersai = createWorkersAI({ binding: this.env.AI });

    const result = streamText({
      // kimi-k2.5 for the chat agent — strong tool-calling support.
      // Llama 3.3 is used in the ResearchWorkflow for pure text generation.
      model: workersai("@cf/moonshotai/kimi-k2.5", {
        sessionAffinity: this.sessionAffinity
      }),
      system: `${SYSTEM_PROMPT}\n\n${getSchedulePrompt({ date: new Date() })}`,
      messages: pruneMessages({
        messages: inlineDataUrls(await convertToModelMessages(this.messages)),
        toolCalls: "before-last-2-messages"
      }),
      tools: {
        ...mcpTools,

        // ── Web Search (auto-execute) ──────────────────────────────
        webSearch: tool({
          description:
            "Search the web for information on a topic. Use this for quick lookups and current information.",
          inputSchema: z.object({
            query: z.string().describe("The search query"),
            maxResults: z
              .number()
              .default(5)
              .describe("Number of results to return (1-10)")
          }),
          execute: async ({ query, maxResults }) => {
            // Use Workers AI to generate contextual search results
            // In production, integrate a real search API
            const searchAI = await this.env.AI.run(
              "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
              {
                messages: [
                  {
                    role: "system",
                    content: `You are a search engine. Return ${Math.min(maxResults, 10)} search results for the query as a JSON array. Each result: {"title": "...", "url": "https://...", "snippet": "2-3 sentence summary"}. Return ONLY the JSON array.`
                  },
                  { role: "user", content: query }
                ]
              }
            );
            const text =
              typeof searchAI === "string"
                ? searchAI
                : (searchAI as { response?: string }).response || "";
            try {
              const match = text.match(/\[[\s\S]*\]/);
              return {
                query,
                results: match ? JSON.parse(match[0]) : []
              };
            } catch {
              return { query, results: [] };
            }
          }
        }),

        // ── Save Note (requires approval) ──────────────────────────
        saveNote: tool({
          description:
            "Save a research note to persistent storage. Requires user approval before saving.",
          inputSchema: z.object({
            title: z.string().describe("Note title"),
            content: z.string().describe("Note content (markdown supported)"),
            tags: z
              .array(z.string())
              .optional()
              .describe("Tags for categorization")
          }),
          needsApproval: async () => true,
          execute: async ({ title, content, tags }) => {
            const noteId = `note-${Date.now()}`;
            await this.env.NOTES_KV.put(
              noteId,
              JSON.stringify({
                title,
                content,
                tags: tags || [],
                createdAt: new Date().toISOString()
              })
            );
            return { noteId, title, status: "saved" };
          }
        }),

        // ── List Notes (auto-execute) ──────────────────────────────
        listNotes: tool({
          description: "List all saved research notes from storage.",
          inputSchema: z.object({}),
          execute: async () => {
            const list = await this.env.NOTES_KV.list();
            if (list.keys.length === 0) return { notes: [], count: 0 };
            const notes = await Promise.all(
              list.keys.map(async (key) => {
                const value = await this.env.NOTES_KV.get(key.name);
                if (!value) return null;
                const parsed = JSON.parse(value);
                return { id: key.name, ...parsed };
              })
            );
            const filtered = notes.filter(Boolean);
            return { notes: filtered, count: filtered.length };
          }
        }),

        // ── Deep Research (requires approval) ──────────────────────
        deepResearch: tool({
          description:
            "Launch a comprehensive multi-step research workflow. This decomposes the query into sub-questions, searches for each, and synthesizes a full report. Use for complex topics. Requires user approval.",
          inputSchema: z.object({
            query: z
              .string()
              .describe("The research topic or question to investigate"),
            depth: z
              .enum(["quick", "thorough"])
              .default("quick")
              .describe(
                "Research depth: quick (3 sub-questions) or thorough (4 sub-questions)"
              )
          }),
          needsApproval: async () => true,
          execute: async ({ query, depth }) => {
            const instanceId = `research-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
            const instance = await this.env.RESEARCH_WORKFLOW.create({
              id: instanceId,
              params: { query, depth }
            });
            return {
              status: "launched",
              instanceId: instance.id,
              message: `Research workflow started for: "${query}". I'll check the results shortly using checkResearch.`
            };
          }
        }),

        // ── Check Research Status (auto-execute) ───────────────────
        checkResearch: tool({
          description:
            "Check the status and results of a running deep research workflow by its instance ID.",
          inputSchema: z.object({
            instanceId: z
              .string()
              .describe("The workflow instance ID to check")
          }),
          execute: async ({ instanceId }) => {
            const instance = await this.env.RESEARCH_WORKFLOW.get(instanceId);
            const status = await instance.status();
            return {
              instanceId,
              status: status.status,
              output: status.output ?? "Research still in progress..."
            };
          }
        }),

        // ── Client-side: Get User Timezone ─────────────────────────
        getUserTimezone: tool({
          description:
            "Get the user's timezone from their browser. Use when you need to know local time.",
          inputSchema: z.object({})
        }),

        // ── Schedule Task ──────────────────────────────────────────
        scheduleTask: tool({
          description:
            "Schedule a task or reminder for later. Use when the user wants to be reminded or wants something done at a specific time.",
          inputSchema: scheduleSchema,
          execute: async ({ when, description }) => {
            if (when.type === "no-schedule") {
              return "Not a valid schedule input";
            }
            const input =
              when.type === "scheduled"
                ? when.date
                : when.type === "delayed"
                  ? when.delayInSeconds
                  : when.type === "cron"
                    ? when.cron
                    : null;
            if (!input) return "Invalid schedule type";
            try {
              this.schedule(input, "executeTask", description, {
                idempotent: true
              });
              return `Task scheduled: "${description}" (${when.type}: ${input})`;
            } catch (error) {
              return `Error scheduling task: ${error}`;
            }
          }
        }),

        // ── Get Scheduled Tasks ────────────────────────────────────
        getScheduledTasks: tool({
          description: "List all tasks that have been scheduled.",
          inputSchema: z.object({}),
          execute: async () => {
            const tasks = this.getSchedules();
            return tasks.length > 0 ? tasks : "No scheduled tasks found.";
          }
        }),

        // ── Cancel Scheduled Task ──────────────────────────────────
        cancelScheduledTask: tool({
          description: "Cancel a scheduled task by its ID.",
          inputSchema: z.object({
            taskId: z.string().describe("The ID of the task to cancel")
          }),
          execute: async ({ taskId }) => {
            try {
              this.cancelSchedule(taskId);
              return `Task ${taskId} cancelled.`;
            } catch (error) {
              return `Error cancelling task: ${error}`;
            }
          }
        })
      },
      stopWhen: stepCountIs(5),
      abortSignal: options?.abortSignal
    });

    return result.toUIMessageStreamResponse();
  }

  async executeTask(description: string, _task: Schedule<string>) {
    console.log(`Executing scheduled task: ${description}`);
    this.broadcast(
      JSON.stringify({
        type: "scheduled-task",
        description,
        timestamp: new Date().toISOString()
      })
    );
  }
}

export default {
  async fetch(request: Request, env: Env) {
    return (
      (await routeAgentRequest(request, env)) ||
      new Response("Not found", { status: 404 })
    );
  }
} satisfies ExportedHandler<Env>;
