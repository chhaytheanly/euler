import { Browser, BrowserContext, chromium, Page } from "playwright-core";

export class BrowserManager {
    private browser: Browser | null = null;

    private sessions = new Map<
        string,
        {
            context: BrowserContext;
            page: Page;
        }
    >();

    async initialize() {
        this.browser = await chromium.launch({
            headless: true,
        });
    }

    async createSession(sessionId: string) {
        if (!this.browser) {
            throw new Error("Browser not initialized");
        }

        if (this.sessions.has(sessionId)) {
            throw new Error("Session already exists");
        }

        const context = await this.browser.newContext();

        const page = await context.newPage();

        this.sessions.set(sessionId, {
            context,
            page,
        });

        return {
            sessionId,
            url: page.url(),
        };
    }

    getPage(sessionId: string): Page {
        const session = this.sessions.get(sessionId);

        if (!session) {
            throw new Error(`Session ${sessionId} not found`);
        }

        return session.page;
    }

    async closeSession(sessionId: string) {
        const session = this.sessions.get(sessionId);

        if (!session) return;

        await session.context.close();

        this.sessions.delete(sessionId);
    }

    async shutdown() {
        for (const sessionId of this.sessions.keys()) {
            await this.closeSession(sessionId);
        }

        await this.browser?.close();

        this.browser = null;
    }
}
