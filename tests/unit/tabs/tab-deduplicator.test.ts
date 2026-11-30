import TabDeduplicator from '../../../src/tab/deduplicator';

import { createTab } from '~util/tabs';
import type { Tab } from '~types';

import { assert } from 'chai';
import sinon from 'sinon/pkg/sinon-esm';

// TODO: investigate https://github.com/acvetkov/sinon-chrome/pull/94 and fork to mock missing APIs
const chrome = require('sinon-chrome/extensions');

declare var global: any;

describe('TabDeduplicator', () => {

	describe('deduplicateTab', () => {
		let tabDeduplicator: TabDeduplicator;
		let tabLock;

		beforeEach(() => {
			global.chrome = chrome;
			chrome.tabs.goBack = sinon.stub();
			chrome.tabs.goBack.resolves();
			chrome.tabs.ungroup = sinon.stub();
			chrome.tabs.ungroup.resolves();
			chrome.tabs.move.resolves();
			tabLock = new Set();
			tabDeduplicator = new TabDeduplicator(tabLock);
		});

		afterEach(() => {
			global.chrome.flush();
		});

		it('shouldnt do anything if lock cannot be acquired', async () => {
			tabLock.add(1);
			const result = await tabDeduplicator.deduplicateTab(createTab({ id: 1 }), []);
			assert(result === false);
			assert(chrome.tabs.remove.notCalled);
		});

		it('should remove relinquish tab lock even if an error occurs', async () => {
			chrome.tabs.goBack.throws(() => {
				assert(tabLock.size === 1);
				return new Error('test');
			});
			const result = await tabDeduplicator.deduplicateTab(
				createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
				[createTab({ id: 2, url: 'theo.lol' })],
			);
			assert(result === false);
			assert(tabLock.size === 0);
		});

		it('shouldnt do anything if opening blank new tab', async () => {
			const result = await tabDeduplicator.deduplicateTab(
				createTab({ id: 1, url: 'chrome://newtab/' }),
				[],
			);
			assert(result === false);
			assert(chrome.tabs.remove.notCalled);
		});

		it('shouldnt do anything if not opening new tab', async () => {
			const result = await tabDeduplicator.deduplicateTab(createTab({ id: 1, url: 'theo.lol' }), []);
			assert(result === false);
			assert(chrome.tabs.remove.notCalled);
		});

		it('shouldnt do anything if existing tab isnt loaded', async () => {
			const result = await tabDeduplicator.deduplicateTab(
				createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
				[createTab({ id: 2, url: 'theo.lol', status: 'loading' })],
			);
			assert(result === false);
			assert(chrome.tabs.highlight.notCalled);
			assert(chrome.windows.update.notCalled);
			assert(chrome.tabs.remove.notCalled);
			assert(chrome.tabs.goBack.notCalled);
		});

		it('shouldnt deduplicate if tabs in different containers and deduplicateAcrossContainers is false', async () => {
			tabDeduplicator.deduplicateAcrossContainers = false;

			const result = await tabDeduplicator.deduplicateTab(
				createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true, cookieStoreId: 'firefox-container-2' }),
				[createTab({ id: 2, url: 'theo.lol', status: 'complete', cookieStoreId: 'firefox-container-1' })],
			);
			assert(result === false);
			assert(chrome.tabs.highlight.notCalled);
			assert(chrome.windows.update.notCalled);
			assert(chrome.tabs.remove.notCalled);
			assert(chrome.tabs.goBack.notCalled);
		});

		// @tbrockman: Leaving here for a bit in case this seems desirable again.
		// 
		// it('shouldnt focus tab if not active', async () => {
		// 	chrome.tabs.get.resolves({ url: 'example.com', status: 'complete' });

		// 	await tabDeduplicator.deduplicateTab(
		// 		{ id: 1, url: 'theo.lol', status: 'loading', active: false },
		// 		[{ id: 2, url: 'theo.lol', status: 'complete' }],
		// 	);
		// 	assert(chrome.tabs.highlight.notCalled);
		// 	assert(chrome.windows.update.notCalled);
		// 	assert(chrome.tabs.remove.notCalled);
		// 	assert(chrome.tabs.goBack.calledOnce);
		// });

		describe('undoNavigation disabled (closeAllDuplicates == true)', () => {
			it('should remove duplicate tab', async () => {
				chrome.tabs.get.resolves({ url: 'about:newtab', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.calledOnce);
				assert(chrome.tabs.goBack.notCalled);
			});

			it('should deduplicate tab with trailing slashes', async () => {
				chrome.tabs.get.resolves({ url: 'theo.lol', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol/', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.calledOnce);
				assert(chrome.tabs.goBack.notCalled);
			})

			it('shouldnt call highlight if feature not supported', async () => {
				tabDeduplicator.canHighlight = false;
				chrome.tabs.get.resolves({ url: 'example.com', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.notCalled);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.calledOnce);
				assert(chrome.tabs.goBack.notCalled);
			})
		})

		describe('undoNavigation enabled (closeAllDuplicates == false)', () => {

			beforeEach(() => {
				tabDeduplicator.closeAllDuplicates = false;
			});

			it('should remove tab if tab goBack url is chrome://newtab/', async () => {
				chrome.tabs.get.resolves({ url: 'chrome://newtab/', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.calledOnce);
				assert(chrome.tabs.goBack.calledOnce);
			});

			it('should remove tab if tab goBack url is about:newtab', async () => {
				chrome.tabs.get.resolves({ url: 'about:newtab', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.calledOnce);
				assert(chrome.tabs.goBack.calledOnce);
			});

			it('should remove tab if tab goBack url is about:blank', async () => {
				chrome.tabs.get.resolves({ url: 'about:blank', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.calledOnce);
				assert(chrome.tabs.goBack.calledOnce);
			});

			it('should remove tab if tab goBack url throws navigation error', async () => {
				chrome.tabs.get.resolves({ url: 'about:blank', status: 'complete' });
				chrome.tabs.goBack.throws(new Error("Cannot find a next page in history."));

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.calledOnce);
				assert(chrome.tabs.goBack.calledOnce);
			});

			it('shouldnt remove tab if tab goBack url is different than before', async () => {
				chrome.tabs.get.resolves({ url: 'example.com', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.notCalled);
				assert(chrome.tabs.goBack.calledOnce);
			});

			it('shouldnt call highlight if feature not supported', async () => {
				tabDeduplicator.canHighlight = false;
				chrome.tabs.get.resolves({ url: 'example.com', status: 'complete' });

				await tabDeduplicator.deduplicateTab(
					createTab({ id: 1, url: 'theo.lol', status: 'loading', active: true }),
					[createTab({ id: 2, url: 'theo.lol', status: 'complete' })],
				);
				assert(chrome.tabs.highlight.notCalled);
				assert(chrome.windows.update.calledOnce);
				assert(chrome.tabs.remove.notCalled);
				assert(chrome.tabs.goBack.calledOnce);
			})

			// @tbrockman: Leaving here for a bit in case this seems desirable again.
			// 
			// it('should remove tab if tab goBack url is the same as before', async () => {
			// 	chrome.tabs.get.resolves({ url: 'theo.lol', status: 'complete' });

			// 	await tabDeduplicator.deduplicateTab(
			// 		{ id: 1, url: 'theo.lol', status: 'loading', active: true },
			// 		[{ id: 2, url: 'theo.lol', status: 'complete' }],
			// 	);
			// 	assert(chrome.tabs.highlight.calledOnce);
			// 	assert(chrome.windows.update.calledOnce);
			// 	assert(chrome.tabs.remove.calledOnce);
			// 	assert(chrome.tabs.goBack.calledOnce);
			// });
		})

		describe('adopting the existing copy', () => {
			const incomingDuplicate = (overrides: Partial<Tab> = {}) => createTab({
				id: 1,
				url: 'theo.lol',
				status: 'loading',
				active: true,
				index: 5,
				windowId: 7,
				...overrides,
			});

			const keptCopy = (overrides: Partial<Tab> = {}) => createTab({
				id: 2,
				url: 'theo.lol',
				status: 'complete',
				index: 1,
				windowId: 7,
				...overrides,
			});

			it('closes the new tab, then moves the kept tab into its slot', async () => {
				chrome.tabs.get.callsFake(async (id) => id === 2 ? keptCopy() : incomingDuplicate());
				chrome.tabs.query.resolves([keptCopy(), incomingDuplicate()]);

				const result = await tabDeduplicator.deduplicateTab(
					incomingDuplicate(),
					[keptCopy(), incomingDuplicate()],
				);

				assert(result === true);
				assert(chrome.tabs.remove.calledWith(1));
				assert(chrome.tabs.move.calledWith(2, { windowId: 7, index: 5 }));
				sinon.assert.callOrder(chrome.tabs.remove, chrome.tabs.move);
				assert(chrome.tabs.highlight.notCalled);
			});

			it('activates the kept tab when the new one was the focused tab', async () => {
				chrome.tabs.get.callsFake(async (id) => id === 2 ? keptCopy() : incomingDuplicate());
				chrome.tabs.query.resolves([keptCopy(), incomingDuplicate()]);

				await tabDeduplicator.deduplicateTab(
					incomingDuplicate(),
					[keptCopy(), incomingDuplicate()],
				);

				assert(chrome.tabs.update.calledWith(2, { active: true }));
			});

			it('leaves focus alone when the duplicate was opened in the background', async () => {
				const background = incomingDuplicate({ active: false });
				chrome.tabs.get.callsFake(async (id) => id === 2 ? keptCopy() : background);
				chrome.tabs.query.resolves([keptCopy(), background]);

				await tabDeduplicator.deduplicateTab(background, [keptCopy(), background]);

				assert(chrome.tabs.move.calledOnce);
				assert(chrome.tabs.update.notCalled);
				assert(chrome.windows.update.notCalled);
			});

			it('pulls the kept tab out of the sweep group before moving it', async () => {
				tabDeduplicator = new TabDeduplicator(tabLock, true, true, true, { managedGroupIds: new Set([3]) });
				chrome.tabs.get.callsFake(async (id) => id === 2 ? keptCopy({ groupId: 3 }) : incomingDuplicate());
				chrome.tabs.query.resolves([keptCopy({ groupId: 3 }), incomingDuplicate()]);

				await tabDeduplicator.deduplicateTab(
					incomingDuplicate(),
					[keptCopy({ groupId: 3 }), incomingDuplicate()],
				);

				assert(chrome.tabs.ungroup.calledWith(2));
				sinon.assert.callOrder(chrome.tabs.ungroup, chrome.tabs.move);
			});

			it('leaves a user group alone', async () => {
				tabDeduplicator = new TabDeduplicator(tabLock, true, true, true, { managedGroupIds: new Set([3]) });
				chrome.tabs.get.callsFake(async (id) => id === 2 ? keptCopy({ groupId: 4 }) : incomingDuplicate());
				chrome.tabs.query.resolves([keptCopy({ groupId: 4 }), incomingDuplicate()]);

				await tabDeduplicator.deduplicateTab(
					incomingDuplicate(),
					[keptCopy({ groupId: 4 }), incomingDuplicate()],
				);

				assert(chrome.tabs.ungroup.notCalled);
				assert(chrome.tabs.move.calledOnce);
			});

			it('focuses instead of moving a pinned tab', async () => {
				const pinned = keptCopy({ pinned: true });
				chrome.tabs.get.callsFake(async (id) => id === 2 ? pinned : incomingDuplicate());
				chrome.tabs.query.resolves([pinned, incomingDuplicate()]);

				await tabDeduplicator.deduplicateTab(incomingDuplicate(), [pinned, incomingDuplicate()]);

				assert(chrome.tabs.highlight.calledOnce);
				assert(chrome.tabs.move.notCalled);
				assert(chrome.tabs.remove.calledWith(1));
			});

			it('focuses instead of moving when the kept tab is alone in its window', async () => {
				const lonely = keptCopy({ windowId: 9 });
				chrome.tabs.get.callsFake(async (id) => id === 2 ? lonely : incomingDuplicate());
				chrome.tabs.query.resolves([lonely]);

				await tabDeduplicator.deduplicateTab(incomingDuplicate(), [lonely, incomingDuplicate()]);

				assert(chrome.tabs.move.notCalled);
				assert(chrome.windows.update.calledWith(9, { focused: true }));
				assert(chrome.tabs.remove.calledWith(1));
			});

			it('never treats an exempt site as a duplicate', async () => {
				tabDeduplicator = new TabDeduplicator(tabLock, true, true, true, { isExempt: () => true });

				const result = await tabDeduplicator.deduplicateTab(
					incomingDuplicate(),
					[keptCopy(), incomingDuplicate()],
				);

				assert(result === false);
				assert(chrome.tabs.remove.notCalled);
				assert(chrome.tabs.move.notCalled);
				assert.equal(tabLock.size, 0);
			});

			it('keeps the navigate-back behaviour when closeAllDuplicates is off', async () => {
				tabDeduplicator = new TabDeduplicator(tabLock, true, false);
				chrome.tabs.get.resolves(keptCopy());

				await tabDeduplicator.deduplicateTab(
					incomingDuplicate(),
					[keptCopy(), incomingDuplicate()],
				);

				assert(chrome.tabs.move.notCalled);
				assert(chrome.tabs.goBack.calledOnce);
			});

			it('does not move anything when the duplicate refuses to close', async () => {
				chrome.tabs.get.callsFake(async (id) => id === 2 ? keptCopy() : incomingDuplicate({ pinned: true }));
				chrome.tabs.query.resolves([keptCopy(), incomingDuplicate()]);

				await tabDeduplicator.deduplicateTab(
					incomingDuplicate(),
					[keptCopy(), incomingDuplicate()],
				);

				assert(chrome.tabs.move.notCalled);
				assert(chrome.tabs.remove.notCalled);
			});
		})
	});
});
