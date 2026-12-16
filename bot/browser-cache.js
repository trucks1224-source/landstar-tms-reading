// Clears a bot browser's saved copies of web files (its cache) through Chrome itself. Cookies and sign-ins stay.
// 2026-12-16: the refresh bot's Chrome kept getting web pages in place of Landstar's own code files, so Landstar's
// site never started in it until its saved copies were cleared. Used by pause-refresh.js and the posting bot.
async function clearBrowserCache(page) {
  let session = null;
  try {
    session = await page.context().newCDPSession(page);
    await session.send('Network.clearBrowserCache');
    await session.send('Storage.clearDataForOrigin', { origin: 'https://portal.landstaronline.com', storageTypes: 'cache_storage,service_workers' }).catch(() => {});
    return true;
  } catch {
    return false;
  } finally {
    if (session) await session.detach().catch(() => {});
  }
}

module.exports = { clearBrowserCache };
