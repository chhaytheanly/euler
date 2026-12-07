import type { BrowserManager } from "./browser-manager";

export class BrowserTools {
    constructor(private readonly browser: BrowserManager) {}

    async navigate(args: { sessionId: string; url: string }) {
        const page = this.browser.getPage(args.sessionId);

        await page.goto(args.url, {
            waitUntil: "domcontentloaded",
            timeout: 30000,
        });

        return {
            url: page.url(),
            title: await page.title(),
        };
    }

    async click(args: { sessionId: string; selector: string }) {
        const page = this.browser.getPage(args.sessionId);

        await page.locator(args.selector).click({
            timeout: 10000,
        });

        return {
            success: true,
            url: page.url(),
        };
    }

    async fill(args: { sessionId: string; selector: string; value: string }) {
        const page = this.browser.getPage(args.sessionId);

        await page.locator(args.selector).fill(args.value);

        return {
            success: true,
        };
    }

    async snapshot(args: { sessionId: string }) {
        const page = this.browser.getPage(args.sessionId);

        return {
            url: page.url(),
            title: await page.title(),
            content: await page.locator("body").innerText(),
        };
    }

    async screenshot(args: { sessionId: string; path?: string }) {
        const page = this.browser.getPage(args.sessionId);

        const path = args.path ?? `screenshot-${Date.now()}.png`;

        await page.screenshot({
            path,
            fullPage: true,
        });

        return {
            success: true,
            path,
        };
    }

    async pressKey(args: { sessionId: string; key: string }) {
        const page = this.browser.getPage(args.sessionId);

        await page.keyboard.press(args.key);

        return {
            success: true,
        };
    }
}
