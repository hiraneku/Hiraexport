/*
 * Hiraexport service worker.
 * Its only job: make the toolbar action open the side panel, so the
 * player list / tracking view stays visible while the game is played.
 * No network, no storage, no timers.
 */
'use strict';

try {
  chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
} catch {
  /* older Chrome: the panel can still be opened from chrome://extensions */
}
