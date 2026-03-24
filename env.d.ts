/* eslint-disable */
declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import("./src/server");
    durableNamespaces: "ChatAgent";
  }
  interface Env {
    AI: Ai;
    ChatAgent: DurableObjectNamespace<import("./src/server").ChatAgent>;
    NOTES_KV: KVNamespace;
    RESEARCH_WORKFLOW: Workflow;
  }
}
interface Env extends Cloudflare.Env {}
