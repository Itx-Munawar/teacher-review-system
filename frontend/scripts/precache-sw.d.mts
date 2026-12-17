export const VERSION_PLACEHOLDER: string;
export const ASSETS_PLACEHOLDER: string;
export function collectPrecacheUrls(fileNames: string[]): string[];
export function precacheVersion(urls: string[]): string;
export function renderServiceWorker(template: string, urls: string[]): string;
export function injectPrecache(buildDir: string): { urls: string[]; version: string };
