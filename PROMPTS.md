# AI Prompts Used During Development

This document records the AI prompts and interactions used to build this project, as required by the assignment guidelines.

## Development Tool

All development was done using **Claude Code** (Anthropic's CLI for Claude), powered by Claude Opus 4.6.

---

## Prompt 1: Initial Project Scaffolding & Architecture

**Prompt:**
> build a project for my job application: Optional Assignment Instructions: We plan to fast track review of candidates who complete an assignment to build a type of AI-powered application on Cloudflare. An AI-powered application should include the following components: LLM (recommend using Llama 3.3 on Workers AI), or an external LLM of your choice. Workflow / coordination (recommend using Workflows, Workers or Durable Objects). User input via chat or voice (recommend using Pages or Realtime). Memory or state. Find additional documentation here. https://agents.cloudflare.com/

**What Claude Did:**
1. Analyzed the Cloudflare Agents documentation and assignment requirements
2. Planned the architecture: ChatAgent (Durable Object) + ResearchWorkflow (Workflow) + KV (notes) + Workers AI (Llama 3.3)
3. Cloned the `cloudflare/agents-starter` template as a foundation
4. Read all template source files to understand the existing patterns

---

## Prompt 2: Naming Requirements

**Prompt:**
> IMPORTANT NOTE: To be considered, your repository name must be prefixed with cf_ai_, must include a README.md file with project documentation and clear running instructions to try out components (either locally or via deployed link). AI-assisted coding is encouraged, but you must include AI prompts used in PROMPTS.md. All work must be original; copying from other submissions is strictly prohibited.

**What Claude Did:**
- Named the project `cf_ai_research_assistant`
- Created this PROMPTS.md file
- Created comprehensive README.md with running instructions

---

## Architecture Decisions Made by AI

Claude proposed the following architecture based on the requirements:

### 1. Smart Research & Task Assistant Concept
Rather than a simple chatbot, Claude designed a research assistant that demonstrates multiple Cloudflare primitives working together.

### 2. Multi-Step Research Workflow
The `ResearchWorkflow` was designed as a `WorkflowEntrypoint` with these steps:
- **parse-query**: Uses Llama 3.3 to decompose a research question into sub-questions
- **search-sub-N**: Individual retryable steps for each sub-question search
- **synthesize-findings**: Uses Llama 3.3 to combine all search results
- **generate-summary**: Creates an executive summary

Each step is idempotent and independently retryable, demonstrating proper Workflow design.

### 3. Three-Tier Storage
- **SQLite** (Durable Object): Chat conversation history (100 messages)
- **KV Namespace**: Persistent research notes with tags
- **Real-time State**: WebSocket-synced state for UI reactivity

### 4. Human-in-the-Loop Approval
`saveNote` and `deepResearch` tools use `needsApproval: async () => true` to require user confirmation before:
- Writing data to persistent storage
- Launching expensive multi-step workflows

### 5. Typed RPC via @callable()
`getNotes()` and `deleteNote()` are exposed as typed RPC methods, allowing the React UI to call them directly without going through the LLM.

---

## Files Created/Modified by AI

| File | Action | Purpose |
|---|---|---|
| `wrangler.jsonc` | Modified | Added KV namespace and Workflow bindings |
| `env.d.ts` | Modified | Added NOTES_KV and RESEARCH_WORKFLOW types |
| `src/server.ts` | Rewritten | Llama 3.3 model, 8 tools, research system prompt |
| `src/research-workflow.ts` | Created | Multi-step WorkflowEntrypoint |
| `src/app.tsx` | Rewritten | Research-focused UI with notes panel |
| `index.html` | Modified | Updated title and description |
| `package.json` | Modified | Updated name and description |
| `README.md` | Created | Project documentation |
| `PROMPTS.md` | Created | This file |
