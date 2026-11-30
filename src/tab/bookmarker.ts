import { type Tab } from '../types';

class TabBookmarker {
	bookmarkFolderName: string;
	enabled: boolean;

	constructor(bookmarkFolderName: string, enabled: boolean = true) {
		this.enabled = enabled;
		this.bookmarkFolderName = bookmarkFolderName;
		this.bookmarkTabs = this.bookmarkTabs.bind(this);
	}

	async bookmarkTabs(tabs: Tab[]): Promise<chrome.bookmarks.BookmarkTreeNode[]> {
		if (!this.enabled || !tabs || tabs.length === 0) return [];

		try {
			const folder = await this.findOrCreateFolder();
			if (!folder?.id) return [];

			// Read the folder's contents once instead of searching the whole
			// bookmark tree for every tab in the batch.
			const existing = await chrome.bookmarks.getChildren(folder.id);
			const knownUrls = new Set(
				existing
					.map((child) => child.url)
					.filter((url): url is string => typeof url === 'string'),
			);

			const created: chrome.bookmarks.BookmarkTreeNode[] = [];

			for (const tab of tabs) {
				if (!tab.url || knownUrls.has(tab.url)) continue;

				try {
					const bookmark = await chrome.bookmarks.create({
						title: tab.title || tab.url,
						url: tab.url,
						parentId: folder.id,
					});
					created.push(bookmark);
					knownUrls.add(tab.url);
				} catch (error) {
					console.error('unable to bookmark tab', tab.url, error);
				}
			}

			return created;
		} catch (error) {
			console.error('unable to bookmark tabs', error);
			return [];
		}
	}

	async findOrCreateFolder(): Promise<chrome.bookmarks.BookmarkTreeNode | undefined> {
		const tree = await chrome.bookmarks.getTree();
		const existing = this.findFolder(tree, this.bookmarkFolderName);
		if (existing) return existing;

		return await chrome.bookmarks.create({ title: this.bookmarkFolderName });
	}

	/**
	 * Find a folder by title.
	 *
	 * chrome.bookmarks.search({ query }) is a substring search over the whole
	 * tree and happily returns a bookmark rather than a folder, which then acts
	 * as an invalid parentId. Walking the tree for a node without a url is the
	 * only reliable way to find a folder.
	 */
	findFolder(
		nodes: chrome.bookmarks.BookmarkTreeNode[],
		title: string,
	): chrome.bookmarks.BookmarkTreeNode | undefined {
		for (const node of nodes ?? []) {
			if (!node.url && node.title === title) return node;
			const match = this.findFolder(node.children ?? [], title);
			if (match) return match;
		}
		return undefined;
	}
}

export default TabBookmarker;
