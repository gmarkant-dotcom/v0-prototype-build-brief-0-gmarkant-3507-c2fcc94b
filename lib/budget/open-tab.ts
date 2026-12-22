/**
 * OPEN A LINK THAT HAS TO BE FETCHED FIRST. Browser only.
 *
 * Safari blocks window.open once an await has run, because it no longer belongs to the click. So the
 * tab is opened empty inside the click and sent to the address when it arrives. Call this directly
 * from the click handler, with nothing awaited before it.
 *
 * OPENER PROTECTION: window.open(..., "noopener") returns no handle, so the tab could not be sent
 * anywhere. The new tab's opener is cut instead, while the tab is still empty and before it loads
 * anything.
 */

type Tab = { opener: unknown; closed: boolean; close: () => void; location: { replace: (url: string) => void } }
type Opener = { open: (url: string, target: string) => Tab | null; location: { origin: string } }

export const TAB_BLOCKED_TEXT = "Your browser blocked the new tab. Allow pop-ups for this site, then press View again."

/** Throws whatever getUrl throws, after closing the empty tab. */
export async function openFetchedLink(getUrl: () => Promise<string>, win: Opener = window as unknown as Opener): Promise<void> {
  const tab = win.open("", "_blank")
  if (!tab) throw new Error(TAB_BLOCKED_TEXT)
  try {
    tab.opener = null
    const url = new URL(await getUrl(), win.location.origin)
    if (url.origin !== win.location.origin) throw new Error("The file could not be opened.")
    if (!tab.closed) tab.location.replace(url.href)
  } catch (e) {
    tab.close()
    throw e
  }
}
