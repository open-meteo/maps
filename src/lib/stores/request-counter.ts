import { get, writable } from 'svelte/store';

import { persisted } from 'svelte-persisted-store';
import { toast } from 'svelte-sonner';

import { browser } from '$app/env';

import { BASE_URI, DATA_SPATIAL_BASE_URI, S3_BASE_URI } from '#lib/helpers.js';

/**
 * Quota of the data API as a response reported it. The API counts weighted
 * calls per minute, hour and day, for everything that shares this public IP
 * address, and reports the window with the fewest calls left: only the server
 * knows these numbers, a count kept here would miss other tabs and devices.
 */
export interface ApiQuota {
	/** Calls allowed in the reported window. */
	limit: number;
	/** Calls left in it, after the request that reported them. */
	remaining: number;
	/** Length of the window in seconds: 60, 3600 or 86400. */
	windowSeconds?: number;
	/** When the window resets (epoch ms). */
	resetAt: number;
}

/** The quota the last response from the data API reported, if any did. */
export const apiQuota = writable<ApiQuota | undefined>(undefined);

/** `quota` while its window lasts: after the reset its numbers say nothing any more. */
export const liveQuota = (quota: ApiQuota | undefined, now: number): ApiQuota | undefined =>
	quota && quota.resetAt > now ? quota : undefined;

/** The quota in the `X-RateLimit-*` headers of a response, or undefined without them. */
export const quotaOf = (headers: Headers): ApiQuota | undefined => {
	const limit = Number(headers.get('x-ratelimit-limit') ?? NaN);
	const remaining = Number(headers.get('x-ratelimit-remaining') ?? NaN);
	const reset = Number(headers.get('x-ratelimit-reset') ?? NaN);
	if (!isFinite(limit) || !isFinite(remaining) || !isFinite(reset)) return undefined;
	const windowSeconds = Number(headers.get('x-ratelimit-window') ?? NaN);
	return {
		limit,
		remaining,
		windowSeconds: isFinite(windowSeconds) ? windowSeconds : undefined,
		resetAt: reset * 1000
	};
};

/** "this minute", "this hour" or "today" for the window a quota is counted over, empty for any other. */
export const quotaWindowLabel = (windowSeconds: number | undefined): string =>
	windowSeconds === 60
		? 'this minute'
		: windowSeconds === 3600
			? 'this hour'
			: windowSeconds === 86400
				? 'today'
				: '';

/** A window can reset slightly after the time the server names, and retries should not arrive together. */
const afterReset = (resetAt: number): number => Math.round(resetAt + 2000 + Math.random() * 3000);

/** How long a rejection without any quota information keeps requests away: the shortest window. */
const UNKNOWN_LIMIT_MS = 60_000;

/**
 * Automatic fallback: while `activeUntil` (epoch ms) is in the future, data
 * requests are rewritten to the uncached S3 origin (no rate limit, slower)
 * and revert when the exhausted quota window resets.
 */
export const s3Fallback = persisted('api-s3-fallback', { activeUntil: 0 });

const s3FallbackActive = (): boolean => get(s3Fallback).activeUntil > Date.now();

/** Rate-limit handling toggles from the settings panel. */
export const rateLimitOptions = persisted('api-rate-limit-options', {
	/** Switch to the S3 endpoint automatically when the quota is used up. */
	autoSwitch: true,
	/** Toasts about reached limits and endpoint switches. */
	notifications: true
});

const notify = (show: () => void): void => {
	if (get(rateLimitOptions).notifications) show();
};

export type EndpointMode = 'default' | 'data-spatial' | 's3' | 'custom';

/** Manual endpoint choice from the settings panel; `custom` uses `customUri`. */
export const endpointChoice = persisted('api-endpoint-choice', {
	mode: 'default' as EndpointMode,
	customUri: ''
});

/** Base URI data requests are rewritten to, or undefined to leave them on BASE_URI. */
const rewriteBase = (): string | undefined => {
	const choice = get(endpointChoice);
	let target: string | undefined;
	if (choice.mode === 'custom') {
		const uri = choice.customUri.trim().replace(/\/+$/, '');
		if (uri) target = uri;
	} else if (choice.mode === 's3') {
		target = S3_BASE_URI;
	} else if (choice.mode === 'data-spatial') {
		target = DATA_SPATIAL_BASE_URI;
	}
	// The automatic fallback applies whenever the effective endpoint is the
	// rate-limited one, whether via BASE_URI or picked explicitly.
	if ((target ?? BASE_URI) === DATA_SPATIAL_BASE_URI && s3FallbackActive()) {
		target = S3_BASE_URI;
	}
	return target === BASE_URI ? undefined : target;
};

/** Manual mode selection; also ends an automatic S3 period. */
export const setEndpointMode = (mode: EndpointMode): void => {
	clearTimeout(switchBackTimer);
	s3Fallback.set({ activeUntil: 0 });
	endpointChoice.update((choice) => ({ ...choice, mode }));
};

let switchBackTimer: ReturnType<typeof setTimeout> | undefined;
/** Whether the switch back is announced: a switch made in silence ends in silence. */
let announceSwitchBack = true;

const scheduleSwitchBack = (): void => {
	const remaining = get(s3Fallback).activeUntil - Date.now();
	if (remaining <= 0) return;
	clearTimeout(switchBackTimer);
	switchBackTimer = setTimeout(() => {
		s3Fallback.set({ activeUntil: 0 });
		if (announceSwitchBack) {
			notify(() => toast.info('API rate limit reset, switched back to the fast endpoint'));
		}
		announceSwitchBack = true;
	}, remaining);
};

const activateS3Fallback = (until: number, announce = true): void => {
	announceSwitchBack = announce;
	s3Fallback.set({ activeUntil: until });
	scheduleSwitchBack();
};

const timeOf = (epochMs: number): string =>
	new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Until when the switch has been offered, so one exhausted window asks once. */
let offeredUntil = 0;

/**
 * No calls are left until `resetAt`: requests to the data API are rejected
 * until then. With the automatic switch they go to S3 meanwhile; without it
 * the switch is offered. The minute window runs out during any larger
 * prefetch and is back within the minute, so only the longer ones are
 * announced.
 */
const onQuotaExhausted = (resetAt: number, windowSeconds: number | undefined): void => {
	if (s3FallbackActive()) return;
	const until = afterReset(resetAt);
	const brief = windowSeconds === 60;
	if (get(rateLimitOptions).autoSwitch) {
		activateS3Fallback(until, !brief);
		if (brief) return;
		// Neutral toast(): the richColors warning variant clashes with the app style.
		notify(() =>
			toast('API rate limit reached', {
				description: `Switched to the slower S3 endpoint until ${timeOf(until)}.`
			})
		);
		return;
	}
	if (brief || Date.now() < offeredUntil) return;
	offeredUntil = until;
	notify(() =>
		toast('API rate limit reached', {
			description: `Requests are rejected until ${timeOf(until)}.`,
			duration: Number.POSITIVE_INFINITY,
			action: {
				label: 'Use slower endpoint',
				onClick: () => activateS3Fallback(until)
			}
		})
	);
};

/**
 * Follow the quota a response from the data API reports. A response that
 * leaves no calls says the next request will be rejected, so the switch does
 * not wait for requests to fail first.
 */
const onResponse = (res: Response): void => {
	const now = Date.now();
	// A response served from a cache carries the quota of an earlier time
	const quota = liveQuota(quotaOf(res.headers), now);
	if (quota) apiQuota.set(quota);
	if (res.status === 429) {
		const retryAfter = Number(res.headers.get('retry-after') ?? NaN);
		if (isFinite(retryAfter)) {
			onQuotaExhausted(now + retryAfter * 1000, quota?.windowSeconds);
		} else if (!quota) {
			onQuotaExhausted(now + UNKNOWN_LIMIT_MS, undefined);
		} else if (quota.remaining < 1) {
			onQuotaExhausted(quota.resetAt, quota.windowSeconds);
		}
		// With calls left it was too many requests at once, which passes by itself
		return;
	}
	if (quota && quota.remaining < 1) onQuotaExhausted(quota.resetAt, quota.windowSeconds);
};

let installed = false;

/**
 * Follow the quota of the data API by wrapping `window.fetch`.
 * All data traffic (block cache misses, HEAD metadata probes, meta JSONs)
 * goes through main-thread fetch, so one wrapper sees it all. While an S3 or
 * custom endpoint override is active, requests are rewritten here at the
 * network layer: URL strings elsewhere (cache keys, UI) keep the canonical
 * endpoint. The block cache keys blocks by the file URL the reader was given,
 * so it stays one shared cache across endpoints: blocks fetched from S3 are
 * served from the cache after switching back, and vice versa.
 */
export const installRequestCounter = (): void => {
	if (!browser || installed) return;
	installed = true;
	scheduleSwitchBack();
	const originalFetch = window.fetch;
	window.fetch = (input, init) => {
		let url = '';
		try {
			url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		} catch {
			// Following the quota must never break a request.
		}
		if (!url.startsWith(BASE_URI)) return originalFetch.call(window, input, init);
		const base = rewriteBase();
		const targetUrl = base ? base + url.slice(BASE_URI.length) : url;
		// Only the rate-limited endpoint reports a quota.
		const limited = targetUrl.startsWith(DATA_SPATIAL_BASE_URI);
		const targetInput = !base
			? input
			: typeof input === 'string' || input instanceof URL
				? targetUrl
				: new Request(targetUrl, input);
		const response = originalFetch.call(window, targetInput, init);
		if (limited) {
			response.then(onResponse).catch(() => {});
		}
		return response;
	};
};
