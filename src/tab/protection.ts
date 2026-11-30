import { isWebUrl } from './liveness';
import type { TabAge } from './liveness';

/**
 * One pure answer to "may an automatic close or group touch this tab at all".
 *
 * Everything that must survive an automatic prune — the tab the user is
 * looking at, a pinned or playing tab, anything the user grouped themselves,
 * anything allowlisted — is refused here, before any age threshold is applied.
 */

export type ProtectionReason =
	| 'no-url'
	| 'unsupported-scheme'
	| 'active'
	| 'pinned'
	| 'audible'
	| 'exempt'
	| 'user-group'
	| 'recently-used'
	| 'unknown-age';

export interface ProtectionContext {
	now: number;
	/** A tab used more recently than this is never touched. */
	graceMs: number;
	/** Returns true when the user's page allowlist covers this url. */
	exempt: (url: string) => boolean;
	/** Group ids that prune itself owns (the auto group). Tabs in ANY other group are protected. */
	managedGroupIds: ReadonlySet<number>;
	/** Tab ids that are the active tab in their window, across all windows. */
	activeTabIds: ReadonlySet<number>;
}

export const RECENCY_GRACE_MS = 15 * 60 * 1000;

/**
 * Why this tab must be left alone, or null when it may be handled.
 *
 * The order is deliberate and stable: scheme and url problems first, then the
 * "the user is here" signals, then ownership, then allowlists, then recency.
 */
export function protectionReason(
	tab: chrome.tabs.Tab,
	age: TabAge,
	ctx: ProtectionContext,
): ProtectionReason | null {
	const url = tab ? tab.url : undefined;
	if (!url) return 'no-url';
	if (!isWebUrl(url)) return 'unsupported-scheme';

	if (tab.id !== undefined && tab.id !== null && ctx.activeTabIds.has(tab.id)) return 'active';
	if (tab.active === true) return 'active';

	if (tab.pinned === true) return 'pinned';
	if (tab.audible === true) return 'audible';

	// groupId is -1 when ungrouped, and 0 is a real group id: never trust truthiness.
	const groupId = tab.groupId;
	if (groupId !== undefined && groupId !== null && groupId >= 0 && !ctx.managedGroupIds.has(groupId)) {
		return 'user-group';
	}

	if (isExempt(url, ctx)) return 'exempt';

	// An unreadable age counts as recent: protect rather than close.
	const ageMs = Number.isFinite(age?.ageMs) ? age.ageMs : 0;
	if (ageMs < ctx.graceMs) return 'recently-used';

	return null;
}

/**
 * A throwing (or missing) allowlist matcher means "keep it": a broken matcher
 * must never be the reason a tab disappears.
 */
function isExempt(url: string, ctx: ProtectionContext): boolean {
	if (typeof ctx.exempt !== 'function') return false;
	try {
		return !!ctx.exempt(url);
	} catch (error) {
		console.debug('exempt matcher threw, treating the tab as exempt', error);
		return true;
	}
}

/** Fill the defaults so callers only pass what they actually know. */
export function buildProtectionContext(
	partial: Partial<ProtectionContext> = {},
): ProtectionContext {
	return {
		now: partial.now ?? Date.now(),
		graceMs: partial.graceMs ?? RECENCY_GRACE_MS,
		exempt: partial.exempt ?? (() => false),
		managedGroupIds: partial.managedGroupIds ?? new Set<number>(),
		activeTabIds: partial.activeTabIds ?? new Set<number>(),
	};
}
