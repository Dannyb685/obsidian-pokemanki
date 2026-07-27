/*
 * Minimal stand-in for the `obsidian` module so the pure logic in src/ can be
 * exercised in plain Node. Only the handful of helpers the logic modules touch
 * are implemented; anything UI-facing is left as a throwing stub.
 */

export function normalizePath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/+/g, "/");
}

export function getAllTags(): string[] {
	return [];
}

export function debounce<T extends (...args: never[]) => unknown>(fn: T): T {
	return fn;
}

export function setIcon(): void {}

class Unsupported {
	constructor() {
		throw new Error("UI classes are not available in tests");
	}
}

export const Plugin = Unsupported;
export const Modal = Unsupported;
export const SuggestModal = Unsupported;
export const PluginSettingTab = Unsupported;
export const Setting = Unsupported;
export const Notice = Unsupported;
export const ItemView = Unsupported;
export const WorkspaceLeaf = Unsupported;
export type App = unknown;
export type TFile = unknown;
