import TabBookmarker from '../../../src/tab/bookmarker';
import TabPruner from '../../../src/tab/pruner';
import { createTab } from '~util/tabs';
import { assert } from 'chai';

const chrome = require('sinon-chrome/extensions');

declare var global: any;

describe('TabPruner', () => {
	let tabPruner: TabPruner;
	let tabBookmarker: TabBookmarker;

	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	beforeEach(() => {
		tabBookmarker = new TabBookmarker('test', false);
		tabPruner = new TabPruner(tabBookmarker);
		chrome.tabs.remove.resolves();
	});

	afterEach(() => {
		global.chrome.flush();
	});

	/** Make chrome.tabs.get answer with the given live tabs. */
	const liveTabs = (tabs) => {
		chrome.tabs.get.callsFake(async (id: number) => {
			const found = tabs.find((tab) => tab.id === id);
			if (!found) throw new Error('No tab with id: ' + id);
			return found;
		});
	};

	it('should close the tabs it verified, one at a time', async () => {
		const tabs = [
			createTab({ id: 1, url: 'https://a.example' }),
			createTab({ id: 2, url: 'https://b.example' }),
		];
		liveTabs(tabs);

		const closed = await tabPruner.pruneTabs(tabs);

		assert.equal(closed.length, 2);
		assert.equal(chrome.tabs.remove.callCount, 2);
		assert.deepEqual(chrome.tabs.remove.getCall(0).args[0], 1);
		assert.deepEqual(chrome.tabs.remove.getCall(1).args[0], 2);
	});

	it('should spare a tab that no longer exists', async () => {
		chrome.tabs.get.rejects(new Error('No tab with id: 1'));

		const closed = await tabPruner.pruneTabs([
			createTab({ id: 1, url: 'https://a.example' }),
		]);

		assert.equal(closed.length, 0);
		assert(chrome.tabs.remove.notCalled);
	});

	it('should spare a tab that became the active tab', async () => {
		liveTabs([createTab({ id: 1, url: 'https://a.example', active: true })]);

		const closed = await tabPruner.pruneTabs([
			createTab({ id: 1, url: 'https://a.example', active: false }),
		]);

		assert.equal(closed.length, 0);
		assert(chrome.tabs.remove.notCalled);
	});

	it('should spare a tab that was pinned', async () => {
		liveTabs([createTab({ id: 1, url: 'https://a.example', pinned: true })]);

		await tabPruner.pruneTabs([createTab({ id: 1, url: 'https://a.example' })]);

		assert(chrome.tabs.remove.notCalled);
	});

	it('should spare a tab that started playing audio', async () => {
		liveTabs([createTab({ id: 1, url: 'https://a.example', audible: true })]);

		await tabPruner.pruneTabs([createTab({ id: 1, url: 'https://a.example' })]);

		assert(chrome.tabs.remove.notCalled);
	});

	it('should spare a tab that navigated somewhere else', async () => {
		liveTabs([createTab({ id: 1, url: 'https://somewhere-else.example' })]);

		await tabPruner.pruneTabs([createTab({ id: 1, url: 'https://a.example' })]);

		assert(chrome.tabs.remove.notCalled);
	});

	it('should spare a tab rejected by the verify hook', async () => {
		liveTabs([createTab({ id: 1, url: 'https://a.example' })]);

		await tabPruner.pruneTabs([createTab({ id: 1, url: 'https://a.example' })], {
			verify: () => false,
		});

		assert(chrome.tabs.remove.notCalled);
	});

	it('should keep closing the rest when one close fails', async () => {
		const tabs = [
			createTab({ id: 1, url: 'https://a.example' }),
			createTab({ id: 2, url: 'https://b.example' }),
		];
		liveTabs(tabs);
		chrome.tabs.remove.onFirstCall().rejects(new Error('cannot close'));
		chrome.tabs.remove.onSecondCall().resolves();

		const closed = await tabPruner.pruneTabs(tabs);

		assert.equal(chrome.tabs.remove.callCount, 2);
		assert.equal(closed.length, 1);
		assert.equal(closed[0].id, 2);
	});

	it('should bookmark before closing', async () => {
		const tabs = [createTab({ id: 1, url: 'https://a.example' })];
		liveTabs(tabs);
		tabPruner.bookmarker = {
			bookmarkTabs: async () => {
				assert(chrome.tabs.remove.notCalled);
				return [];
			},
		} as any;

		await tabPruner.pruneTabs(tabs);

		assert(chrome.tabs.remove.calledOnce);
	});
});
