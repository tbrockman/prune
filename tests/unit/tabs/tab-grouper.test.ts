import TabGrouper from '../../../src/tab/grouper';
import { createTab } from '~util/tabs';
import { assert } from 'chai';
import sinon from 'sinon';

const chrome = require('sinon-chrome/extensions');

declare var global: any;

describe('TabGrouper', () => {
	let tabGrouper: TabGrouper;

	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	beforeEach(() => {
		chrome.tabs.group = sinon.stub();
		chrome.tabGroups = {
			query: sinon.stub(),
			update: sinon.stub(),
			move: sinon.stub(),
			get: sinon.stub(),
		};
		chrome.tabGroups.query.resolves([]);
		chrome.tabGroups.update.resolves();
		chrome.tabGroups.move.resolves();
		tabGrouper = new TabGrouper();
	});

	afterEach(() => {
		global.chrome.flush();
	});

	const liveTabs = (tabs) => {
		chrome.tabs.get.callsFake(async (id: number) => {
			const found = tabs.find((tab) => tab.id === id);
			if (!found) throw new Error('No tab with id: ' + id);
			return found;
		});
	};

	it('should do nothing when disabled', async () => {
		tabGrouper.enabled = false;
		await tabGrouper.groupTabs([createTab({ id: 1, groupId: -1 })], { title: 'test' });
		assert(chrome.tabs.group.notCalled);
	});

	it('should not group tabs which are already grouped', async () => {
		const tabs = [createTab({ id: 1, groupId: 1 })];
		liveTabs(tabs);

		await tabGrouper.groupTabs(tabs, { title: 'test' });

		assert(chrome.tabGroups.query.notCalled);
		assert(chrome.tabs.group.notCalled);
	});

	it('should treat group id 0 as a real group', async () => {
		// groupId 0 is falsy, which the old truthiness check read as "ungrouped".
		const tabs = [createTab({ id: 1, groupId: 0 })];
		liveTabs(tabs);

		await tabGrouper.groupTabs(tabs, { title: 'test' });

		assert(chrome.tabs.group.notCalled);
	});

	it('should group one tab under an existing group', async () => {
		const tabs = [createTab({ id: 1, groupId: -1 })];
		liveTabs(tabs);
		chrome.tabGroups.query.resolves([{ id: 7, title: 'old tabs' }]);
		chrome.tabs.group.resolves();

		await tabGrouper.groupTabs(tabs, { title: 'old tabs' });

		assert(chrome.tabs.group.calledOnce);
		const args = chrome.tabs.group.getCall(0).args[0];
		assert.deepEqual(args.tabIds, [1]);
		assert.equal(args.groupId, 7);
		assert(chrome.tabGroups.update.notCalled);
	});

	it('should create a group when none exists with that title', async () => {
		const tabs = [
			createTab({ id: 1, groupId: -1 }),
			createTab({ id: 2, groupId: -1 }),
		];
		liveTabs(tabs);
		chrome.tabGroups.query.resolves([{ id: 3, title: 'not old tabs' }]);
		chrome.tabs.group.resolves(9);

		await tabGrouper.groupTabs(tabs, { title: 'old tabs', collapsed: true });

		const args = chrome.tabs.group.getCall(0).args[0];
		assert.equal(args.tabIds.length, 2);
		assert(chrome.tabGroups.update.calledOnce);
		assert.equal(chrome.tabGroups.update.getCall(0).args[0], 9);
		assert(chrome.tabGroups.move.calledOnce);
	});

	it('should spare a tab that is no longer ungrouped', async () => {
		liveTabs([createTab({ id: 1, groupId: 4 })]);
		chrome.tabGroups.query.resolves([{ id: 7, title: 'old tabs' }]);

		await tabGrouper.groupTabs([createTab({ id: 1, groupId: -1 })], { title: 'old tabs' });

		assert(chrome.tabs.group.notCalled);
	});

	it('should spare a pinned tab', async () => {
		liveTabs([createTab({ id: 1, groupId: -1, pinned: true })]);
		chrome.tabGroups.query.resolves([{ id: 7, title: 'old tabs' }]);

		await tabGrouper.groupTabs([createTab({ id: 1, groupId: -1 })], { title: 'old tabs' });

		assert(chrome.tabs.group.notCalled);
	});

	it('should spare a tab rejected by the verify hook', async () => {
		liveTabs([createTab({ id: 1, groupId: -1 })]);
		chrome.tabGroups.query.resolves([{ id: 7, title: 'old tabs' }]);

		await tabGrouper.groupTabs([createTab({ id: 1, groupId: -1 })], { title: 'old tabs' }, {
			verify: () => false,
		});

		assert(chrome.tabs.group.notCalled);
	});
});
