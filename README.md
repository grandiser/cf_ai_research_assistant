# cf_ai_research_assistant

An AI-powered Smart Research & Task Assistant built entirely on the Cloudflare platform. This application demonstrates deep integration of multiple Cloudflare primitives: **Workers AI** (Kimi K2.5 for chat + Llama 3.3 70B for research workflows), **Durable Objects** (via the Agents SDK), **Workflows** (multi-step research orchestration), and **KV** (persistent note storage).

## What It Does

This is a conversational research assistant that can:

- **Search the web** for information on any topic using Workers AI
- **Launch deep research workflows** that decompose complex questions into sub-questions, search for each independently, and synthesize comprehensive reports
- **Save and manage research notes** with tags, persisted in Cloudflare KV
- **Schedule tasks and reminders** using the Agents SDK scheduling system
- **Understand images** via multimodal capabilities
- **Connect to MCP servers** for extensible tool access

## Architecture

```
User (Browser)
  │
  ├── React UI (Vite + Tailwind + Kumo design system)
  │     └── useAgentChat() hook ── WebSocket ──┐
  │                                             │
  │                                             ▼
  │                                    ChatAgent (Durable Object)
  │                                     ├── Kimi K2.5 via Workers AI (chat + tool calling)
  │                                     ├── SQLite (chat history, 100 messages)
  │                                     ├── KV (persistent research notes)
  │                                     ├── Scheduled tasks (alarms)
  │                                     ├── MCP server connections
  │                                     └── Triggers ResearchWorkflow
  │                                             │
  │                                             ▼
  │                                    ResearchWorkflow (Workflow)
  │                                     ├── Step 1: Decompose query (Llama 3.3 70B)
  │                                     ├── Step 2a-c: Search sub-questions (Llama 3.3, retryable)
  │                                     ├── Step 3: Synthesize findings (Llama 3.3)
  │                                     └── Step 4: Generate summary (Llama 3.3)
```

### How Requirements Are Met

| Requirement | Implementation |
|---|---|
| **LLM** | Dual-model setup via Workers AI: **Kimi K2.5** for the chat agent (strong tool-calling support) + **Llama 3.3 70B** for all research workflow steps (pure text generation). Intentional model selection based on task requirements. |
| **Workflow / Coordination** | `ResearchWorkflow` (WorkflowEntrypoint) with 4+ durable steps and automatic retries. ChatAgent (Durable Object) coordinates all state. |
| **User Input via Chat** | React UI with `useAgentChat` hook, real-time WebSocket connection, streaming responses, image attachments |
| **Memory / State** | Three tiers: (1) Chat history in DO SQLite, (2) Research notes in KV namespace, (3) Real-time state sync via `setState`/WebSocket |

### Key Design Decisions

- **Human-in-the-loop**: `saveNote` and `deepResearch` tools require explicit user approval before executing — demonstrating that permanent writes and expensive operations need consent
- **Workflow step isolation**: Each search sub-question is its own retryable step with independent retry config, so a transient failure on one doesn't replay the others
- **Three storage tiers**: SQLite (conversation), KV (notes), in-memory state (real-time UI) — each used for what it does best
- **Typed RPC via `@callable()`**: The `getNotes()` and `deleteNote()` methods expose direct typed APIs to the frontend, bypassing the LLM for UI-driven operations

## Running Locally

### Prerequisites

- [Node.js](https://nodejs.org/) v18+
- A Cloudflare account (free tier works)
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) (installed as a dev dependency)

### Setup

```bash
# 1. Clone the repository
git clone <repo-url> cf_ai_research_assistant
cd cf_ai_research_assistant

# 2. Install dependencies
npm install

# 3. Create the KV namespace (for deployed version)
npx wrangler kv namespace create NOTES_KV
# Copy the output ID into wrangler.jsonc under kv_namespaces[0].id

# 4. Start the dev server
npm run dev
```

The app will be available at `http://localhost:5173` (or the port Vite assigns).

> **Note**: Workers AI, KV, and Workflows all work in local development via Wrangler's local runtime. No API keys are needed.

### Deploying to Cloudflare

```bash
# Create the KV namespace for production (if not done already)
npx wrangler kv namespace create NOTES_KV
# Update wrangler.jsonc with the production KV ID

# Deploy
npm run deploy
```

## Project Structure

```
cf_ai_research_assistant/
├── src/
│   ├── server.ts              # ChatAgent (Durable Object) + tools + fetch handler
│   ├── research-workflow.ts   # ResearchWorkflow (WorkflowEntrypoint)
│   ├── app.tsx                # React chat UI with notes panel
│   ├── client.tsx             # React entry point
│   ├── styles.css             # Tailwind + Kumo styles
│   └── decorators.ts          # Babel decorator plugin for @callable()
├── wrangler.jsonc             # Cloudflare config (DO, KV, Workflows, AI bindings)
├── env.d.ts                   # TypeScript types for Env bindings
├── index.html                 # HTML entry point
├── vite.config.ts             # Vite config with Cloudflare plugin
├── package.json
├── PROMPTS.md                 # AI prompts used during development
└── README.md                  # This file
```

## Tools Available in the Chat

| Tool | Type | Approval | Description |
|---|---|---|---|
| `webSearch` | Server-side | Auto | Search the web for information |
| `deepResearch` | Server-side | Required | Launch a multi-step research workflow |
| `checkResearch` | Server-side | Auto | Check status of a running workflow |
| `saveNote` | Server-side | Required | Save a note to KV storage |
| `listNotes` | Server-side | Auto | List all saved notes |
| `scheduleTask` | Server-side | Auto | Schedule a reminder/task |
| `getScheduledTasks` | Server-side | Auto | List scheduled tasks |
| `cancelScheduledTask` | Server-side | Auto | Cancel a scheduled task |
| `getUserTimezone` | Client-side | N/A | Get browser timezone |

## Tech Stack

- **Runtime**: Cloudflare Workers + Durable Objects
- **AI Models**: Kimi K2.5 (chat agent) + Meta Llama 3.3 70B (research workflows) via Workers AI
- **Orchestration**: Cloudflare Workflows
- **Storage**: Durable Object SQLite + KV
- **Frontend**: React 19, Vite 8, Tailwind CSS 4, Cloudflare Kumo design system
- **SDK**: Cloudflare Agents SDK, Vercel AI SDK
- **Language**: TypeScript

## License

MIT
