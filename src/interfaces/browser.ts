export interface AgentTool {
    name: string;
    description: string;
    schema?: Record<string, unknown>;
    parameters: Record<string, unknown>;

    execute: (args: any) => Promise<unknown>;
}
