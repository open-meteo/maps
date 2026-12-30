/**
 * Drop what a service worker of an earlier build precached wrongly: the page
 * itself under the name of a script. The server answers a path it does not
 * have with the page and 200, and a worker installed while its deploy was
 * still rolling out stored that answer (see service-worker/index.ts, which
 * now refuses to). Such a worker keeps serving the page for the script, so
 * the weather workers cannot start, until every tab of its build is closed.
 * With the entry gone it falls back to the network, where the script is.
 */
export const dropBrokenPrecache = async (): Promise<void> => {
	try {
		for (const name of await caches.keys()) {
			if (!name.startsWith('app-shell-')) continue;
			const cache = await caches.open(name);
			for (const request of await cache.keys()) {
				if (!new URL(request.url).pathname.includes('/_app/immutable/')) continue;
				const response = await cache.match(request);
				if (response?.headers.get('content-type')?.includes('text/html')) {
					await cache.delete(request);
				}
			}
		}
	} catch {
		// No Cache API (an insecure context, storage switched off): nothing was precached either
	}
};
