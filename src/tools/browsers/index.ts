import type { BrowserManager } from "./browser-manager";
import {
    browserClickSchema,
    browserFillSchema,
    browserNavigateSchema,
    browserPressKeySchema,
    browserScreenshotSchema,
    browserSnapshotSchema,
} from "./browser-schema";
import { BrowserTools } from "./browser-tool";

export function createBrowserTools(manager: BrowserManager) {
    const browser = new BrowserTools(manager);

    return [
        {
            name: "browser_navigate",
            description: "Navigate to a website URL",
            schema: browserNavigateSchema,
            execute: (args: unknown) => browser.navigate(browserNavigateSchema.parse(args)),
        },
        {
            name: "browser_click",
            description: "Click an element on the webpage",
            schema: browserClickSchema,
            execute: (args: unknown) => browser.click(browserClickSchema.parse(args)),
        },
        {
            name: "browser_fill",
            description: "Fill an input field",
            schema: browserFillSchema,
            execute: (args: unknown) => browser.fill(browserFillSchema.parse(args)),
        },
        {
            name: "browser_snapshot",
            description: "Inspect webpage content",
            schema: browserSnapshotSchema,
            execute: (args: unknown) => browser.snapshot(browserSnapshotSchema.parse(args)),
        },
        {
            name: "browser_screenshot",
            description: "Capture webpage screenshot",
            schema: browserScreenshotSchema,
            execute: (args: unknown) => browser.screenshot(browserScreenshotSchema.parse(args)),
        },
        {
            name: "browser_press_key",
            description: "Press a keyboard key",
            schema: browserPressKeySchema,
            execute: (args: unknown) => browser.pressKey(browserPressKeySchema.parse(args)),
        },
    ];
}
