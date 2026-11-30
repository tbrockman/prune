import TabBookmarker from '../../../src/tab/bookmarker';
import { assert } from 'chai';

const chrome = require('sinon-chrome/extensions');

declare var global: any;

describe('TabBookmarker', () => {
	let tabBookmarker: TabBookmarker;

	before(() => {
		global.chrome = chrome;
		global.chrome.flush();
	});

	beforeEach(() => {
		global.chrome = chrome;
		tabBookmarker = new TabBookmarker('test');
		chrome.bookmarks.create.resolves({ id: 'new-bookmark' });
	});

	afterEach(() => {
		global.chrome.flush();
	});

	const treeWith = (children) => [
		{
			id: '0',
			title: '',
			children: [{ id: '1', title: 'Bookmarks bar', children }, { id: '2', title: 'Other bookmarks' }],
		},
	];

	it('should add bookmarks to an existing folder', async () => {
		chrome.bookmarks.getTree.resolves(
			treeWith([{ id: 'folder-1', title: 'test' }]),
		);
		chrome.bookmarks.getChildren.withArgs('folder-1').resolves([]);

		await tabBookmarker.bookmarkTabs([
			{ id: 1, title: 'a', url: 'https://a.example' } as any,
		]);

		assert(chrome.bookmarks.getTree.calledOnce);
		const created = chrome.bookmarks.create.getCall(0).args[0];
		assert.equal(created.parentId, 'folder-1');
		assert.equal(created.url, 'https://a.example');
	});

	it('should create the folder when it does not exist', async () => {
		chrome.bookmarks.getTree.resolves(treeWith([]));
		chrome.bookmarks.create.withArgs({ title: 'test' }).resolves({ id: 'folder-new' });
		chrome.bookmarks.getChildren.withArgs('folder-new').resolves([]);

		await tabBookmarker.bookmarkTabs([
			{ id: 1, title: 'a', url: 'https://a.example' } as any,
		]);

		assert(chrome.bookmarks.create.calledWith({ title: 'test' }));
	});

	it('should not bookmark a url already in the folder', async () => {
		chrome.bookmarks.getTree.resolves(treeWith([{ id: 'folder-1', title: 'test' }]));
		chrome.bookmarks.getChildren.withArgs('folder-1').resolves([
			{ id: 'bm-1', url: 'https://a.example' },
		]);

		await tabBookmarker.bookmarkTabs([
			{ id: 1, title: 'a', url: 'https://a.example' } as any,
		]);

		assert(chrome.bookmarks.create.notCalled);
	});

	it('should not mistake a bookmark for the folder', async () => {
		// A bookmark node has a url; using it as parentId used to throw.
		chrome.bookmarks.getTree.resolves(
			treeWith([{ id: 'bm-1', title: 'test', url: 'https://a.example' }]),
		);
		chrome.bookmarks.create.withArgs({ title: 'test' }).resolves({ id: 'folder-new' });
		chrome.bookmarks.getChildren.withArgs('folder-new').resolves([]);

		await tabBookmarker.bookmarkTabs([
			{ id: 2, title: 'b', url: 'https://b.example' } as any,
		]);

		assert(chrome.bookmarks.create.calledWith({ title: 'test' }));
	});

	it('should not do anything if disabled', async () => {
		tabBookmarker.enabled = false;

		const created = await tabBookmarker.bookmarkTabs([
			{ id: 1, title: 'a', url: 'https://a.example' } as any,
		]);

		assert.deepEqual(created, []);
		assert(chrome.bookmarks.getTree.notCalled);
	});

	it('should never throw when bookmarks are unavailable', async () => {
		chrome.bookmarks.getTree.rejects(new Error('no bookmarks permission'));

		const created = await tabBookmarker.bookmarkTabs([
			{ id: 1, title: 'a', url: 'https://a.example' } as any,
		]);

		assert.deepEqual(created, []);
	});
});
