import { pollTabForStatus } from "~util"
import { type Tab } from "../types"
import { removeTrailingSlashes } from "~util/string"

const NEW_TAB_URLS = ["chrome://newtab", "edge://newtab", "about:newtab", "about:blank", "chrome://startpageshared", ""]

export interface DedupeContext {
  /** Returns true for a url that must never be treated as a duplicate. */
  isExempt?: (url: string) => boolean
  /** Group ids created by the age sweep. */
  managedGroupIds?: ReadonlySet<number>
}

class TabDeduplicator {
  tabLock: Set<number>
  canHighlight: boolean
  closeAllDuplicates: boolean
  deduplicateAcrossContainers: boolean
  context: DedupeContext

  constructor(tabLock: Set<number>, canHighlight = true, closeAllDuplicates = true, deduplicateAcrossContainers = true, context: DedupeContext = {}) {
    this.tabLock = tabLock
    this.canHighlight = canHighlight
    this.closeAllDuplicates = closeAllDuplicates
    this.deduplicateAcrossContainers = deduplicateAcrossContainers
    this.context = context
    this.deduplicateTab = this.deduplicateTab.bind(this)
  }

  async undoNavigation(tab: Tab) {
    // Try to navigate backwards on the previous tab, polling until the navigation is complete (timing out after 10s)
    try {
      await chrome.tabs.goBack(tab.id)
      const updated = await pollTabForStatus(tab, "complete", 10000)

      // If the tab was previously opened by explicitly creating a new tab, and navigating to the link
      // Or if we still have the same URL after going back, remove the tab.
      if (NEW_TAB_URLS.includes(removeTrailingSlashes(updated.url ?? ""))) {
        await this.closeIfStillSafe(tab)
      }
    } catch (e) {
      console.debug("error caught while deduplicating", e)

      if (e?.message?.includes("Cannot find a next page in history")) {
        await this.closeIfStillSafe(tab)
      } else {
        throw e
      }
    }
  }

  /**
   * Closing a duplicate is only ever safe for a tab the browser still agrees is
   * an ordinary tab: a tab that started playing audio or got pinned between the
   * decision and this call must be left alone.
   */
  async closeIfStillSafe(tab: Tab): Promise<boolean> {
    if (tab.id === undefined || tab.id === null) return false

    let live: chrome.tabs.Tab
    try {
      live = await chrome.tabs.get(tab.id)
    } catch (e) {
      return false
    }

    if (!live) return false
    if (live.pinned || live.audible) return false

    try {
      await chrome.tabs.remove(tab.id)
      return true
    } catch (e) {
      console.error("error removing a duplicate tab", e)
      return false
    }
  }

  private async focusOriginal(original: Tab) {
    if (this.canHighlight) {
      await chrome.tabs.highlight({ tabs: original.index, windowId: original.windowId })
    } else {
      await chrome.tabs.update(original.id, { active: true })
    }
    await chrome.windows.update(original.windowId, { focused: true })
  }

  /**
   * Adopting the existing copy means moving it into the slot the duplicate is
   * vacating. That is only safe for an ordinary tab: a pinned tab stays where it
   * is, and moving the only tab out of a window closes that window. A null
   * result means "fall back to focusing the existing tab".
   */
  private async canAdopt(original: Tab): Promise<chrome.tabs.Tab | null> {
    let live: chrome.tabs.Tab
    try {
      live = await chrome.tabs.get(original.id)
    } catch (e) {
      console.debug("unable to re-read the existing tab", e)
      return null
    }

    if (!live) return null
    if (live.pinned) return null

    let windowTabs: chrome.tabs.Tab[]
    try {
      windowTabs = await chrome.tabs.query({ windowId: live.windowId })
    } catch (e) {
      console.debug("unable to count the tabs in the window", e)
      return null
    }

    // Moving the only tab out of a window closes that window.
    if (!windowTabs || windowTabs.length <= 1) return null

    return live
  }

  private async moveAdopted(originalId: number, incoming: Tab) {
    try {
      await chrome.tabs.move(originalId, { windowId: incoming.windowId, index: incoming.index })
    } catch (e) {
      console.debug("unable to move the existing tab", e)
    }

    // A duplicate opened in the background asked for nothing, so it gets
    // nothing: activating a tab and dressing its window are both for a tab the
    // user is actually opening.
    if (!incoming.active) return

    try {
      await chrome.tabs.update(originalId, { active: true })
    } catch (e) {
      console.debug("unable to activate the existing tab", e)
    }

    try {
      await chrome.windows.update(incoming.windowId, { focused: true })
    } catch (e) {
      console.debug("unable to focus the window", e)
    }
  }

  async deduplicateTab(tab: Tab, openTabs: Tab[]) {
    tab.id = tab.id ?? -1
    const url = removeTrailingSlashes(tab.url ?? "")

    console.debug("open tabs when checking to deduplicate tab", openTabs, this.tabLock, tab.id, tab.url, url)

    if (
      tab.id < 0 ||
      this.tabLock.has(tab.id) ||
      NEW_TAB_URLS.includes(url) ||
      tab.pinned ||
      tab.audible
    ) {
      return false
    }

    // A site on the never-close list bows out before the lock is taken: an
    // exempt tab must never look like a deduplication in progress to a
    // concurrent event.
    try {
      if (this.context.isExempt?.(url)) return false
    } catch (e) {
      console.debug("exempt matcher failed", e)
    }

    this.tabLock.add(tab.id)

    try {
      // Chromes query pattern matching doesn't seem to work on certain exact matches
      // so we grab all opened tabs and check it ourselves
      const index = openTabs.findIndex((t) => {
        return t.id != tab.id &&
          url == removeTrailingSlashes(t.url ?? "") &&
          t.status == "complete" && // check that the existing tab is also already loaded
          (this.deduplicateAcrossContainers || t.cookieStoreId == tab.cookieStoreId)
      })

      if (index === -1) return false

      const original = openTabs[index]
      if (original.id === undefined || original.id === null) return false

      // The snapshot this decision is based on can be stale: a second tab of the
      // same url finishing its load concurrently would otherwise let both tabs
      // close each other.
      try {
        const liveOriginal = await chrome.tabs.get(original.id)
        if (!liveOriginal) return false
      } catch (e) {
        return false
      }

      console.debug("deduplicating tab", tab.id, tab, "closeAllDuplicates", this.closeAllDuplicates, "canHighlight", this.canHighlight, "openTabs", openTabs, "index", index)

      if (this.closeAllDuplicates) {
        const live = await this.canAdopt(original)
        if (live) {
          // A survivor parked in the age sweep's group is collapsed away, so it
          // has to come back out before it can be moved into view.
          if (live.groupId >= 0 && this.context.managedGroupIds?.has(live.groupId)) {
            try {
              await chrome.tabs.ungroup(live.id)
            } catch (e) {
              console.debug("unable to pull the kept tab out of its group", e)
            }
          }
          // Closing first makes incoming.index the exact destination slot: moving
          // first would drift by one when the survivor sat to the left of it.
          const closed = await this.closeIfStillSafe(tab)
          if (closed) await this.moveAdopted(live.id, tab)
        } else {
          await this.focusOriginal(original)
          await this.closeIfStillSafe(tab)
        }
      } else {
        await this.focusOriginal(original)
        await this.undoNavigation(tab)
      }

      return true
    } catch (e) {
      console.error("error deduplicating tab", e)
      return false
    } finally {
      this.tabLock.delete(tab.id)
    }
  }
}
export default TabDeduplicator
