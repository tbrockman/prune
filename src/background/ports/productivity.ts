import type { PlasmoMessaging } from '@plasmohq/messaging'
import { Storage } from '@plasmohq/storage'
import { SyncStorageKeys } from '~enums'
import { getLedger } from '~tab/ledger'
import { parseUrl, resolveTabAge } from '~tab/liveness'
import { getMatchingFilters } from '~util/filter'
import { config as _config, type PruneConfig } from '~util/config'

class ProductivityPortHandler {
	storage: Storage
	config: PruneConfig

	constructor(storage: Storage, config: PruneConfig = _config) {
		this.storage = storage
		this.config = config
	}

	async handle(req, res) {
		console.debug('received req', req)

		let openTabs = await chrome.tabs.query({})
		let domainFilters = await this.storage.get<string[]>(
			SyncStorageKeys.PRODUCTIVITY_SUSPEND_DOMAINS,
		)

		if (domainFilters == undefined) {
			domainFilters = this.config.productivity.domains
		}

		const extensionUrlPrefix = chrome.runtime.getURL('')
		const ledger = await getLedger()
		const now = Date.now()

		openTabs = openTabs.filter((tab) => {
			if (!tab.url || tab.url.startsWith(extensionUrlPrefix)) return false

			const parsed = parseUrl(tab.url)
			if (!parsed) return false

			return getMatchingFilters(parsed, domainFilters).length == 0
		})

		// Most recently used first: the productive tab the user left last.
		openTabs = openTabs.sort((a, b) => {
			return (
				resolveTabAge(a, ledger[String(a.id)]?.at, now).ageMs -
				resolveTabAge(b, ledger[String(b.id)]?.at, now).ageMs
			)
		})

		if (openTabs.length > 0) {
			console.debug('focusing last productive tab', openTabs[0])
			chrome.tabs.update(openTabs[0].id, { active: true })
		} else {
			console.debug('didnt find a productive tab to focus')
		}

		res.send({})
	}
}

const handler: PlasmoMessaging.PortHandler = async (req, res) => {
	const storage = new Storage()
	const handler = new ProductivityPortHandler(storage)
	return handler.handle(req, res)
}

export default handler
