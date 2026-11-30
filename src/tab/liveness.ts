/**
 * The single place that answers "when was this tab last used".
 *
 * chrome.tabs.Tab.lastAccessed is missing on Firefox and Safari, so callers
 * fall back to the ledger (see ./ledger) and, failing that, treat the tab as
 * brand new. Treating an unknown age as ancient is the one thing this module
 * must never do: that would close the tab a user is working in.
 */

export type LivenessSource = 'browser' | 'ledger' | 'first-seen';

export interface TabAge {
	/** Epoch ms: the best-known time the tab was last used. Always a finite, positive number. */
	at: number;
	source: LivenessSource;
	/** now - at, clamped to >= 0. */
	ageMs: number;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A usable timestamp is a real, positive epoch value: 0, negatives and NaN are not. */
function isUsableTimestamp(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Resolve the age of a tab.
 *
 * Order: the browser's own lastAccessed, then our ledger, then "we have just
 * seen it now". A tab we know nothing about is therefore new, never ancient.
 */
export function resolveTabAge(
	tab: Pick<chrome.tabs.Tab, 'lastAccessed'> | undefined,
	ledgerAt: number | undefined,
	now: number = Date.now(),
): TabAge {
	// A clock that is broken must not become the reference point either.
	const reference = isUsableTimestamp(now) ? now : Date.now();
	const browserAt = tab ? tab.lastAccessed : undefined;

	if (isUsableTimestamp(browserAt)) {
		return { at: browserAt, source: 'browser', ageMs: Math.max(0, reference - browserAt) };
	}

	if (isUsableTimestamp(ledgerAt)) {
		return { at: ledgerAt, source: 'ledger', ageMs: Math.max(0, reference - ledgerAt) };
	}

	return { at: reference, source: 'first-seen', ageMs: 0 };
}

/** Parse a url, returning null instead of throwing on anything unusable. */
export function parseUrl(rawUrl: string | undefined): URL | null {
	if (!rawUrl || typeof rawUrl !== 'string') return null;
	try {
		return new URL(rawUrl);
	} catch {
		return null;
	}
}

/** True only for http: and https:, i.e. tabs an extension may actually move or close. */
export function isWebUrl(rawUrl: string | undefined): boolean {
	const url = parseUrl(rawUrl);
	return !!url && (url.protocol === 'http:' || url.protocol === 'https:');
}

/** Compact, human age: 'just now', '12m', '5h', '3d'. */
export function formatAge(ageMs: number): string {
	if (!Number.isFinite(ageMs) || ageMs < MINUTE_MS) return 'just now';
	if (ageMs < HOUR_MS) return `${Math.floor(ageMs / MINUTE_MS)}m`;
	if (ageMs < DAY_MS) return `${Math.floor(ageMs / HOUR_MS)}h`;
	return `${Math.floor(ageMs / DAY_MS)}d`;
}
