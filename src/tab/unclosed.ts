import type { Tab } from '../types';

/**
 * A local, bounded log of tabs that prune moved or closed.
 *
 * This is the user's safety net: every automatic close or group move is
 * recorded here so the popup can offer a one-click undo. It intentionally
 * lives in chrome.storage.local (not session) so an undo still works after a
 * browser restart, and is capped + expired so it cannot grow without bound.
 */

export const UNCLOSED_STORAGE_KEY = 'unclosed-v1';
export const UNCLOSED_MAX_ENTRIES = 100;
export const UNCLOSED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type UnclosedAction = 'closed' | 'grouped';
export type UnclosedReason = 'stale' | 'lru' | 'duplicate' | 'manual';

export interface UnclosedEntry {
	/** Stable id for this event, used by the popup when restoring. */
	id: string;
	tabId: number;
	url: string;
	title: string;
	windowId: number;
	index: number;
	pinned: boolean;
	/** Epoch ms. */
	at: number;
	action: UnclosedAction;
	reason: UnclosedReason;
	/** Set for 'grouped' entries so an undo can ungroup instead of reopening. */
	groupId?: number;
}

type UnclosedState = { entries: UnclosedEntry[] };

function getArea(): chrome.storage.StorageArea | null {
	try {
		return chrome.storage && chrome.storage.local ? chrome.storage.local : null;
	} catch {
		return null;
	}
}

function isEntry(value: unknown): value is UnclosedEntry {
	const entry = value as UnclosedEntry;
	return (
		!!entry &&
		typeof entry === 'object' &&
		typeof entry.id === 'string' &&
		typeof entry.url === 'string' &&
		typeof entry.at === 'number'
	);
}

function prune(entries: UnclosedEntry[], now = Date.now()): UnclosedEntry[] {
	return entries
		.filter(isEntry)
		.filter((entry) => now - entry.at <= UNCLOSED_TTL_MS)
		.sort((a, b) => b.at - a.at)
		.slice(0, UNCLOSED_MAX_ENTRIES);
}

// Serialise read-modify-write so concurrent prunes cannot drop each other's
// entries. A service worker restart resets this, which is acceptable: the log
// is best-effort, and the in-memory queue only matters while we are running.
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
	const run = queue.then(task, task);
	queue = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

async function readState(): Promise<UnclosedEntry[]> {
	const area = getArea();
	if (!area) return [];
	try {
		const stored = await area.get(UNCLOSED_STORAGE_KEY);
		const raw = stored?.[UNCLOSED_STORAGE_KEY] as UnclosedState | undefined;
		return Array.isArray(raw?.entries) ? prune(raw.entries) : [];
	} catch (error) {
		console.debug('unable to read the unclosed log', error);
		return [];
	}
}

async function writeState(entries: UnclosedEntry[]): Promise<void> {
	const area = getArea();
	if (!area) return;
	try {
		await area.set({ [UNCLOSED_STORAGE_KEY]: { entries: prune(entries) } });
	} catch (error) {
		console.debug('unable to write the unclosed log', error);
	}
}

export interface UnclosedInput {
	tabId?: number;
	url?: string;
	title?: string;
	windowId?: number;
	index?: number;
	pinned?: boolean;
	groupId?: number;
}

/**
 * Record that a tab was closed or moved. Never throws: losing a log entry must
 * not abort a prune.
 */
export function recordUnclosed(
	tab: UnclosedInput,
	action: UnclosedAction,
	reason: UnclosedReason = 'stale',
	now = Date.now(),
): Promise<void> {
	return enqueue(async () => {
		if (!tab.url) return;
		const entry: UnclosedEntry = {
			id: `${now}-${tab.tabId ?? 'x'}-${action}`,
			tabId: tab.tabId ?? -1,
			url: tab.url,
			title: tab.title ?? '',
			windowId: tab.windowId ?? -1,
			index: tab.index ?? 0,
			pinned: !!tab.pinned,
			at: now,
			action,
			reason,
			groupId: tab.groupId,
		};
		const entries = await readState();
		// Collapse immediate repeats (a tab cannot be closed twice), keeping the
		// newest event for the same url + action.
		const deduped = entries.filter(
			(existing) => !(existing.url === entry.url && existing.action === entry.action),
		);
		await writeState([entry, ...deduped]);
	});
}

/** Newest first, already pruned by age and size. */
export async function listUnclosed(): Promise<UnclosedEntry[]> {
	await queue;
	return readState();
}

/**
 * Undo one entry.
 *
 * - 'closed'  → reopen the url in the window it came from (or any window).
 * - 'grouped' → if the tab is still open, pull it back out of the group and
 *               focus it; otherwise reopen it.
 *
 * Returns true when the tab is back in front of the user.
 */
export function restoreUnclosed(id: string): Promise<boolean> {
	return enqueue(async () => {
		const entries = await readState();
		const entry = entries.find((candidate) => candidate.id === id);
		if (!entry) return false;

		const remaining = entries.filter((candidate) => candidate.id !== id);
		await writeState(remaining);

		try {
			if (entry.action === 'grouped') {
				const openTabs = await chrome.tabs.query({});
				const live = openTabs.find(
					(tab) => tab.url === entry.url || (entry.tabId > 0 && tab.id === entry.tabId),
				);
				if (live?.id !== undefined) {
					if (live.groupId >= 0) {
						await chrome.tabs.ungroup(live.id);
					}
					await chrome.tabs.update(live.id, { active: true });
					await chrome.windows.update(live.windowId, { focused: true });
					return true;
				}
			}

			const created = await chrome.tabs.create({
				url: entry.url,
				active: true,
				pinned: entry.pinned,
			});
			if (created?.windowId !== undefined) {
				await chrome.windows.update(created.windowId, { focused: true });
			}
			return true;
		} catch (error) {
			console.debug('unable to restore a tab', error);
			return false;
		}
	});
}

export function clearUnclosed(): Promise<void> {
	return enqueue(async () => {
		await writeState([]);
	});
}

/** Test seam: drop all pending writes so unit tests start from a clean queue. */
export function resetUnclosedQueueForTests() {
	queue = Promise.resolve();
}

/** Convenience for callers that already have a chrome.tabs.Tab. */
export function fromTab(tab: Tab): UnclosedInput {
	return {
		tabId: tab.id,
		url: tab.url,
		title: tab.title,
		windowId: tab.windowId,
		index: tab.index,
		pinned: tab.pinned,
		groupId: tab.groupId,
	};
}
