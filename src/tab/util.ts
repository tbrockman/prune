import { getMatchingFilters, getNonExemptFilters } from "~util/filter";
import type { SyncKeyValues } from "~util/storage";

export function tabExemptionsApply(options: SyncKeyValues, tab: chrome.tabs.Tab) {
    let matches = []

    if (options['skip-exempt-pages'] && tab.url) {
        const exemptPages = options['exempt-pages'];
        matches = getMatchingFilters(new URL(tab.url), exemptPages);
        console.debug('exempt pages', exemptPages, 'matches', matches, 'checking', tab.url)
    }
    return matches.length > 0;
}

/**
 * A prefix matcher over a user-typed site list. The more of the url a pattern
 * spells out, the fewer pages it covers; an unparsable url never matches.
 */
export function buildUrlMatcher(patterns: string[]): (url: string) => boolean {
    if (!Array.isArray(patterns) || patterns.length === 0) {
        return () => false;
    }

    return (rawUrl: string) => {
        try {
            return getMatchingFilters(new URL(rawUrl), patterns).length > 0;
        } catch (e) {
            console.debug('unable to match a url against the list', rawUrl, e);
            return false;
        }
    };
}

export function getSuspendPageRedirectUrl(tab: chrome.tabs.Tab, filters: string[], exemptions: Record<string, any>) {
    const nonExemptFilters = getNonExemptFilters(filters, exemptions)
    const matchingFilters = getMatchingFilters(new URL(tab.url), nonExemptFilters);
    console.debug('filters', nonExemptFilters, 'matchingFilters', matchingFilters)

    if (matchingFilters.length > 0) {
        console.debug('suspended page', tab.url);
        let url = chrome.runtime.getURL('tabs/suspended.html')
        const params = new URLSearchParams({
            url: tab.url,
            matched_by: matchingFilters.join(','),
        })
        url += '?' + params.toString();
        return url;
    }
    return null;
}