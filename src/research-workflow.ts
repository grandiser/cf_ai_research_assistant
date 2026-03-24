import {
  WorkflowEntrypoint,
  type WorkflowStep,
  type WorkflowEvent
} from "cloudflare:workers";

interface ResearchParams {
  query: string;
  depth: "quick" | "thorough";
}

interface SearchResult {
  question: string;
  sources: Array<{ title: string; url: string; snippet: string }>;
}

interface ResearchOutput {
  query: string;
  subQuestions: string[];
  searchResults: SearchResult[];
  synthesis: string;
  summary: string;
  completedAt: string;
}

export class ResearchWorkflow extends WorkflowEntrypoint<Env, ResearchParams> {
  async run(
    event: WorkflowEvent<ResearchParams>,
    step: WorkflowStep
  ): Promise<ResearchOutput> {
    const { query, depth } = event.payload;

    // Step 1: Decompose the research query into focused sub-questions
    const subQuestions = await step.do("parse-query", async () => {
      const count = depth === "thorough" ? 4 : 3;
      const result = await this.env.AI.run(
        "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        {
          messages: [
            {
              role: "system",
              content: `You are a research planning assistant. Given a research query, decompose it into exactly ${count} focused, specific sub-questions that together would comprehensively cover the topic. Return ONLY a JSON array of strings, no other text. Example: ["question 1", "question 2", "question 3"]`
            },
            { role: "user", content: query }
          ]
        }
      );
      const text =
        typeof result === "string"
          ? result
          : (result as { response?: string }).response || "";
      try {
        const match = text.match(/\[[\s\S]*\]/);
        return match ? JSON.parse(match[0]) : [query];
      } catch {
        return [query];
      }
    });

    // Step 2: Search for each sub-question (each is its own retryable step)
    const searchResults: SearchResult[] = [];
    for (let i = 0; i < subQuestions.length; i++) {
      const result = await step.do(
        `search-sub-${i}`,
        {
          retries: { limit: 2, delay: "3 seconds", backoff: "linear" }
        },
        async () => {
          // Use Workers AI to generate simulated but realistic search results
          // In production, replace with a real search API (e.g., Brave Search, Google)
          const searchResponse = await this.env.AI.run(
            "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
            {
              messages: [
                {
                  role: "system",
                  content:
                    "You are a search engine. Given a query, return 3 realistic search results as a JSON array. Each result must have: title (string), url (realistic URL string), snippet (2-3 sentence informative snippet). Return ONLY the JSON array."
                },
                { role: "user", content: subQuestions[i] }
              ]
            }
          );
          const text =
            typeof searchResponse === "string"
              ? searchResponse
              : (searchResponse as { response?: string }).response || "";
          let sources;
          try {
            const match = text.match(/\[[\s\S]*\]/);
            sources = match
              ? JSON.parse(match[0])
              : [
                  {
                    title: `Result for: ${subQuestions[i]}`,
                    url: "https://example.com",
                    snippet: `Information about ${subQuestions[i]}`
                  }
                ];
          } catch {
            sources = [
              {
                title: `Result for: ${subQuestions[i]}`,
                url: "https://example.com",
                snippet: `Information about ${subQuestions[i]}`
              }
            ];
          }
          return { question: subQuestions[i], sources } as SearchResult;
        }
      );
      searchResults.push(result);
    }

    // Step 3: Synthesize all findings into a comprehensive report
    const synthesis = await step.do("synthesize-findings", async () => {
      const result = await this.env.AI.run(
        "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        {
          messages: [
            {
              role: "system",
              content:
                "You are a research analyst. Synthesize the following search results into a well-structured, comprehensive research report. Use markdown formatting with headers, bullet points, and bold text for key findings. Cite sources where relevant."
            },
            {
              role: "user",
              content: `Original query: "${query}"\n\nSearch Results:\n${JSON.stringify(searchResults, null, 2)}`
            }
          ]
        }
      );
      return typeof result === "string"
        ? result
        : (result as { response?: string }).response || "";
    });

    // Step 4: Generate an executive summary
    const summary = await step.do("generate-summary", async () => {
      const result = await this.env.AI.run(
        "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        {
          messages: [
            {
              role: "system",
              content:
                "Create a concise executive summary (3-5 sentences) of this research report. Highlight the most important findings and actionable insights."
            },
            { role: "user", content: synthesis }
          ]
        }
      );
      return typeof result === "string"
        ? result
        : (result as { response?: string }).response || "";
    });

    return {
      query,
      subQuestions,
      searchResults,
      synthesis,
      summary,
      completedAt: new Date().toISOString()
    };
  }
}
