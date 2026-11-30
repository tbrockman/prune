import { type Tab } from '../types';
import TabBookmarker from './bookmarker';
import { fromTab, recordUnclosed, type UnclosedReason } from './unclosed';

export interface PruneOptions {
	reason?: UnclosedReason;
	/**
	 * Last gate before a tab is closed, called with the tab as it exists in the
	 * browser right now. Return false to spare it.
	 */
	verify?: (live: chrome.tabs.Tab) => boolean;
}

class TabPruner {
	bookmarker: TabBookmarker;

	constructor(bookmarker: TabBookmarker) {
		this.bookmarker = bookmarker;
		this.pruneTabs = this.pruneTabs.bind(this);
	}

	/**
	 * Close tabs, one at a time, re-reading each from the browser first.
	 *
	 * A candidate list is a snapshot of a decision made moments ago. In between,
	 * the user can switch to the tab, pin it, start audio in it, or navigate it
	 * somewhere else. Every one of those means "do not close this".
	 */
	async pruneTabs(tabs: Tab[], options: PruneOptions = {}): Promise<Tab[]> {
		if (!tabs || tabs.length === 0) return [];

		const reason = options.reason ?? 'stale';
		const confirmed: Tab[] = [];

		for (const tab of tabs) {
			if (tab.id === undefined || tab.id === null) continue;

			let live: chrome.tabs.Tab;
			try {
				live = await chrome.tabs.get(tab.id);
			} catch (error) {
				console.debug('tab is already gone', tab.id);
				continue;
			}

			if (live?.id === undefined) continue;
			if (live.url !== tab.url) continue;
			if (live.active || live.pinned || live.audible) continue;
			if (options.verify && !options.verify(live)) continue;

			confirmed.push(live as Tab);
		}

		if (confirmed.length === 0) return [];

		// Bookmarks must land before the tabs go away, or a failed close takes
		// the bookmark with it and a successful close has nothing to show.
		try {
			await this.bookmarker.bookmarkTabs(confirmed);
		} catch (error) {
			console.error('unable to bookmark tabs before closing them', error);
		}

		const closed: Tab[] = [];

		for (const tab of confirmed) {
			try {
				await chrome.tabs.remove(tab.id);
				closed.push(tab);
				await recordUnclosed(fromTab(tab), 'closed', reason);
			} catch (error) {
				console.error('unable to close tab', tab.id, error);
			}
		}

		console.debug('closed tabs', closed.map((tab) => tab.url));
		return closed;
	}
}

export default TabPruner;
