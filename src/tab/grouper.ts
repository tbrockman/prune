import { type Tab } from '../types';
import { fromTab, recordUnclosed, type UnclosedReason } from './unclosed';

export interface GroupProperties {
	title: string;
	color?: string;
	collapsed?: boolean;
}

export interface GroupOptions {
	reason?: UnclosedReason;
	/** Last gate, called with the tab as it exists in the browser right now. */
	verify?: (live: chrome.tabs.Tab) => boolean;
}

class TabGrouper {
	enabled: boolean;

	constructor(enabled: boolean = true) {
		this.groupTabs = this.groupTabs.bind(this);
		this.enabled = enabled;
	}

	async groupTabs(
		tabs: Tab[],
		groupProperties: GroupProperties,
		options: GroupOptions = {},
	): Promise<number[]> {
		if (!this.enabled || !tabs || tabs.length === 0) return [];

		const candidates = tabs.filter(
			(tab) =>
				tab.id !== undefined &&
				tab.id !== null &&
				// groupId is -1 when ungrouped. Zero is a real group id, so this
				// must never be a truthiness check.
				(tab.groupId ?? -1) < 0,
		);

		if (candidates.length === 0) return [];

		const confirmed: Tab[] = [];
		for (const tab of candidates) {
			let live: chrome.tabs.Tab;
			try {
				live = await chrome.tabs.get(tab.id);
			} catch (error) {
				console.debug('tab is already gone', tab.id);
				continue;
			}

			if (live?.id === undefined) continue;
			if ((live.groupId ?? -1) >= 0) continue;
			if (live.pinned) continue;
			if (options.verify && !options.verify(live)) continue;

			confirmed.push(live as Tab);
		}

		if (confirmed.length === 0) return [];

		// confirmed is non-empty, so this is a valid non-empty tuple.
		const tabIds = confirmed.map((tab) => tab.id) as [number, ...number[]];
		let groupId: number | undefined;

		try {
			const existing = await this.findGroup(groupProperties.title);

			if (existing !== undefined) {
				// Reuse the group the user already has rather than creating a
				// second one with the same name.
				await chrome.tabs.group({ tabIds, groupId: existing });
				groupId = existing;
			} else {
				const created = await chrome.tabs.group({ tabIds });
				if (created !== undefined) {
					groupId = created;
					await chrome.tabGroups.update(created, this.updatePropertiesFor(groupProperties));
					// Put the group at the front: stale tabs should not sit in the
					// middle of the tab strip.
					await chrome.tabGroups.move(created, { index: 0 });
				}
			}
		} catch (error) {
			console.error('unable to group tabs', error);
			return [];
		}

		for (const tab of confirmed) {
			await recordUnclosed(
				fromTab({ ...tab, groupId: groupId ?? tab.groupId } as Tab),
				'grouped',
				options.reason ?? 'stale',
			);
		}

		return tabIds;
	}

	private updatePropertiesFor(
		groupProperties: GroupProperties,
	): Parameters<typeof chrome.tabGroups.update>[1] {
		return {
			title: groupProperties.title,
			collapsed: groupProperties.collapsed,
			color: groupProperties.color as Parameters<typeof chrome.tabGroups.update>[1]['color'],
		};
	}

	/** The id of an existing group with this title, if there is one. */
	async findGroup(title: string): Promise<number | undefined> {
		if (typeof chrome.tabGroups?.query !== 'function') return undefined;

		try {
			const groups = await chrome.tabGroups.query({ title });
			const match = groups.find((group) => group.title === title);
			return match?.id;
		} catch (error) {
			console.debug('unable to read tab groups', error);
			return undefined;
		}
	}
}

export default TabGrouper;
