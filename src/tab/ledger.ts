/**
 * Fallback record of "when did we ourselves see this tab used".
 *
 * Keyed by TAB ID, never by url: two tabs on the same url age independently,
 * and a tab that navigates keeps its own history. It only matters on browsers
 * without chrome.tabs.Tab.lastAccessed (Firefox, Safari), and it survives a
 * service worker restart because it lives in chrome.storage.session when that
 * area exists (chrome.storage.local otherwise).
 */

export const LEDGER_STORAGE_KEY = 'tab-ledger-v1';
export const LEDGER_MAX_ENTRIES = 500;
export const LEDGER_FLUSH_MS = 200;

const LEDGER_VERSION = 1;

export interface TabLedgerEntry {
	/** Epoch ms: when prune last saw this tab used. */
	at: number;
	url?: string;
}

export type TabLedger = Record<string, TabLedgerEntry>;

interface LedgerState {
	v: 1;
	tabs: TabLedger;
}

/** A usable timestamp is a real, positive epoch value: 0, negatives and NaN are not. */
function isUsableTimestamp(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * session storage is the right home (it dies with the browser session and is
 * not shared with content scripts), but it does not exist on every target, so
 * probe defensively and fall back to local.
 */
function getArea(): chrome.storage.StorageArea | null {
	try {
		const session = chrome.storage?.session;
		if (session && typeof session.get === 'function' && typeof session.set === 'function') {
			return session;
		}
	} catch {
		// Firefox / Safari may not expose chrome.storage.session at all.
	}
	try {
		const local = chrome.storage?.local;
		if (local && typeof local.get === 'function' && typeof local.set === 'function') {
			return local;
		}
	} catch {
		// Nothing usable: callers just get an empty ledger.
	}
	return null;
}

function emptyState(): LedgerState {
	return { v: LEDGER_VERSION, tabs: {} };
}

function withUrl(entry: TabLedgerEntry, url: string | undefined): TabLedgerEntry {
	const next = url ?? entry.url;
	return next ? { at: entry.at, url: next } : { at: entry.at };
}

/** Keep only well-formed entries, keyed by their numeric tab id. */
function normalise(raw: unknown): LedgerState {
	const source = (raw as LedgerState | undefined)?.tabs;
	if (!source || typeof source !== 'object') return emptyState();
	const tabs: TabLedger = {};
	for (const [key, value] of Object.entries(source)) {
		const entry = value as TabLedgerEntry;
		if (!entry || typeof entry !== 'object' || !isUsableTimestamp(entry.at)) continue;
		const id = Number(key);
		if (!Number.isFinite(id)) continue;
		tabs[String(id)] = withUrl(entry, undefined);
	}
	return { v: LEDGER_VERSION, tabs: capEntries(tabs) };
}

/** Cap the map at LEDGER_MAX_ENTRIES, dropping the oldest by at. */
function capEntries(tabs: TabLedger): TabLedger {
	const keys = Object.keys(tabs);
	if (keys.length <= LEDGER_MAX_ENTRIES) return tabs;
	const kept = keys.sort((a, b) => tabs[b].at - tabs[a].at).slice(0, LEDGER_MAX_ENTRIES);
	const capped: TabLedger = {};
	for (const key of kept) capped[key] = tabs[key];
	return capped;
}

async function readState(): Promise<LedgerState> {
	const area = getArea();
	if (!area) return emptyState();
	try {
		const stored = await area.get(LEDGER_STORAGE_KEY);
		return normalise(stored?.[LEDGER_STORAGE_KEY]);
	} catch (error) {
		console.debug('unable to read the tab ledger', error);
		return emptyState();
	}
}

async function writeState(state: LedgerState): Promise<void> {
	const area = getArea();
	if (!area) return;
	try {
		await area.set({ [LEDGER_STORAGE_KEY]: state });
	} catch (error) {
		console.debug('unable to write the tab ledger', error);
	}
}

// Visits are debounced into one write per LEDGER_FLUSH_MS, and every write runs
// through this queue so two callers cannot read-modify-write over each other.
// A service worker restart drops the queue, which is acceptable: the ledger is
// best-effort bookkeeping, not user data.
let pending: Map<string, TabLedgerEntry> = new Map();
let timer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
	const run = chain.then(task, task);
	chain = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

/** Take the buffered visits, leaving anything that arrives later for the next flush. */
function takePending(): Map<string, TabLedgerEntry> {
	if (pending.size === 0) return new Map();
	const batch = pending;
	pending = new Map();
	return batch;
}

function mergeEntries(base: TabLedger, batch: Map<string, TabLedgerEntry>): TabLedger {
	const tabs: TabLedger = { ...base };
	for (const [key, entry] of batch) {
		const existing = tabs[key];
		if (existing && existing.at >= entry.at) {
			// Never let an older observation overwrite a newer one.
			tabs[key] = existing.url ? existing : withUrl(existing, entry.url);
			continue;
		}
		tabs[key] = withUrl({ at: entry.at }, entry.url ?? existing?.url);
	}
	return tabs;
}

/** Merge the not-yet-written visits on top of stored state, for readers. */
function mergePending(tabs: TabLedger): TabLedger {
	return mergeEntries(tabs, pending);
}

function clearTimer() {
	if (timer !== null) {
		clearTimeout(timer);
		timer = null;
	}
}

function scheduleFlush() {
	if (timer !== null) return;
	timer = setTimeout(() => {
		timer = null;
		void flushPending();
	}, LEDGER_FLUSH_MS);
	// Never keep a unit test process (or an idle worker) alive for a flush.
	const handle = timer as unknown as { unref?: () => void };
	if (handle && typeof handle.unref === 'function') handle.unref();
}

/** Write the buffered visits now. Always resolves; failures are logged only. */
function flushPending(): Promise<void> {
	clearTimer();
	if (pending.size === 0) {
		return chain.then(
			() => undefined,
			() => undefined,
		);
	}
	return enqueue(async () => {
		const batch = takePending();
		if (batch.size === 0) return;
		const state = await readState();
		await writeState({ v: LEDGER_VERSION, tabs: capEntries(mergeEntries(state.tabs, batch)) });
	}).then(
		() => undefined,
		(error) => {
			console.debug('unable to flush the tab ledger', error);
		},
	);
}

/**
 * Record one visit. Ignores tabs without an id, and never replaces a newer
 * timestamp with an older one. Never rejects.
 */
export function recordTabVisit(
	tab: Pick<chrome.tabs.Tab, 'id' | 'url' | 'lastAccessed'>,
): Promise<void> {
	return recordTabVisits([tab]);
}

/** Record a batch of visits (one debounced write). Never rejects. */
export function recordTabVisits(
	tabs: Array<Pick<chrome.tabs.Tab, 'id' | 'url' | 'lastAccessed'>>,
): Promise<void> {
	try {
		const now = Date.now();
		const list = Array.isArray(tabs) ? tabs : [];
		for (const tab of list) {
			if (!tab || tab.id === undefined || tab.id === null) continue;
			const at = isUsableTimestamp(tab.lastAccessed) ? tab.lastAccessed : now;
			const key = String(tab.id);
			const previous = pending.get(key);
			if (previous && previous.at >= at) {
				if (!previous.url && tab.url) previous.url = tab.url;
				continue;
			}
			pending.set(key, withUrl({ at }, tab.url));
		}
		if (pending.size > 0) scheduleFlush();
	} catch (error) {
		console.debug('unable to record a tab visit', error);
	}
	return Promise.resolve();
}

/** The whole ledger, including visits that have not been written yet. */
export async function getLedger(): Promise<TabLedger> {
	try {
		await chain;
		const state = await readState();
		return mergePending(state.tabs);
	} catch (error) {
		console.debug('unable to read the tab ledger', error);
		return {};
	}
}

/** Epoch ms we last saw this tab used, or undefined when we never have. */
export async function getLedgerEntry(tabId: number | undefined): Promise<number | undefined> {
	if (!isUsableTimestamp(tabId) && tabId !== 0) return undefined;
	try {
		await chain;
		const state = await readState();
		const entry = mergePending(state.tabs)[String(tabId)];
		return entry && isUsableTimestamp(entry.at) ? entry.at : undefined;
	} catch (error) {
		console.debug('unable to read a tab ledger entry', error);
		return undefined;
	}
}

/** Drop entries whose tab id is not open any more. Never rejects. */
export function rollLedger(openTabIds: Set<number>): Promise<void> {
	return enqueue(async () => {
		clearTimer();
		const state = await readState();
		const merged = mergeEntries(state.tabs, takePending());
		const open = openTabIds ?? new Set<number>();
		const tabs: TabLedger = {};
		for (const [key, entry] of Object.entries(merged)) {
			const id = Number(key);
			if (Number.isFinite(id) && open.has(id)) tabs[key] = entry;
		}
		await writeState({ v: LEDGER_VERSION, tabs: capEntries(tabs) });
	}).then(
		() => undefined,
		(error) => {
			console.debug('unable to roll the tab ledger', error);
		},
	);
}

/** Forget everything. Never rejects. */
export function clearLedger(): Promise<void> {
	return enqueue(async () => {
		clearTimer();
		pending.clear();
		await writeState(emptyState());
	}).then(
		() => undefined,
		(error) => {
			console.debug('unable to clear the tab ledger', error);
		},
	);
}

/** Test seam: await every buffered and in-flight write. */
export async function flushLedgerForTests(): Promise<void> {
	try {
		await flushPending();
		await chain;
	} catch (error) {
		console.debug('unable to flush the tab ledger', error);
	}
}

/** Test seam: drop the queue, the timer and the buffered visits. */
export function resetLedgerForTests(): void {
	clearTimer();
	pending = new Map();
	chain = Promise.resolve();
}
