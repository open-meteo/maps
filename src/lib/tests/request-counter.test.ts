import { get } from 'svelte/store';

import { toast } from 'svelte-sonner';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
	apiQuota,
	endpointChoice,
	installRequestCounter,
	liveQuota,
	quotaOf,
	rateLimitOptions,
	s3Fallback,
	setEndpointMode
} from '#lib/stores/request-counter.js';

import { BASE_URI, S3_BASE_URI } from '#lib/helpers.js';

vi.mock('$app/env', () => ({ browser: true }));
vi.mock('svelte-sonner', () => ({ toast: Object.assign(vi.fn(), { info: vi.fn() }) }));

// The wrapper installs itself on `window.fetch`; the spy stands in for the original.
const originalFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
vi.stubGlobal('window', { fetch: originalFetch });

const path = '/dwd_icon_d2/2026-09-09T0000/2026-09-09T0600.om';

/** A response of the data API with `remaining` calls left in a window that resets in `resetIn` seconds. */
const answer = (
	remaining: number,
	resetIn: number,
	init: { status?: number; window?: number; retryAfter?: number } = {}
): Response => {
	const headers: Record<string, string> = {
		'X-RateLimit-Cost': '1.0',
		'X-RateLimit-Limit': init.window === 86400 ? '10000.0' : '600.0',
		'X-RateLimit-Remaining': remaining.toFixed(1),
		'X-RateLimit-Window': String(init.window ?? 60),
		'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + resetIn)
	};
	if (init.retryAfter !== undefined) headers['Retry-After'] = String(init.retryAfter);
	return new Response(null, { status: init.status ?? 200, headers });
};

describe('installRequestCounter', () => {
	beforeAll(() => {
		installRequestCounter();
	});

	afterEach(() => {
		originalFetch.mockClear();
		vi.mocked(toast).mockClear();
		setEndpointMode('default');
		apiQuota.set(undefined);
		rateLimitOptions.set({ autoSwitch: true, notifications: true });
	});

	it('passes requests through untouched while no endpoint override is active', async () => {
		const input = BASE_URI + path;
		await window.fetch(input);
		expect(originalFetch).toHaveBeenCalledWith(input, undefined);
	});

	it('rewrites the endpoint at the network layer, below the block cache key', async () => {
		setEndpointMode('s3');
		// Callers (and thus the block cache, keyed by the file URL) keep using BASE_URI.
		await window.fetch(BASE_URI + path);
		expect(originalFetch).toHaveBeenCalledWith(S3_BASE_URI + path, undefined);
	});

	it('keeps method and headers of a rewritten Request', async () => {
		setEndpointMode('s3');
		await window.fetch(
			new Request(BASE_URI + path, { method: 'HEAD', headers: { Range: 'bytes=0-1' } })
		);
		const sent = originalFetch.mock.calls[0][0] as Request;
		expect(sent.url).toBe(S3_BASE_URI + path);
		expect(sent.method).toBe('HEAD');
		expect(sent.headers.get('range')).toBe('bytes=0-1');
	});

	it('applies the automatic S3 fallback while it is active', async () => {
		setEndpointMode('data-spatial');
		s3Fallback.set({ activeUntil: Date.now() + 60_000 });
		await window.fetch(BASE_URI + path);
		expect(originalFetch).toHaveBeenCalledWith(S3_BASE_URI + path, undefined);
	});

	it('uses a custom endpoint without its trailing slash', async () => {
		endpointChoice.set({ mode: 'custom', customUri: 'https://example.org/data_spatial/' });
		await window.fetch(BASE_URI + path);
		expect(originalFetch).toHaveBeenCalledWith(
			'https://example.org/data_spatial' + path,
			undefined
		);
	});

	it('follows the quota the rate-limited endpoint reports', async () => {
		setEndpointMode('data-spatial');
		originalFetch.mockResolvedValueOnce(answer(412, 30));
		await window.fetch(BASE_URI + path);
		expect(get(apiQuota)).toMatchObject({ limit: 600, remaining: 412, windowSeconds: 60 });
		// Another endpoint has no say in it, whatever it answers
		setEndpointMode('s3');
		originalFetch.mockResolvedValueOnce(answer(3, 30));
		await window.fetch(BASE_URI + path);
		expect(get(apiQuota)?.remaining).toBe(412);
	});

	it('ignores the quota of a response from before the reset', async () => {
		setEndpointMode('data-spatial');
		originalFetch.mockResolvedValueOnce(answer(0, -5));
		await window.fetch(BASE_URI + path);
		expect(get(apiQuota)).toBeUndefined();
		expect(get(s3Fallback).activeUntil).toBe(0);
	});

	it('switches to S3 once a response leaves no calls, until just after the reset', async () => {
		setEndpointMode('data-spatial');
		const reset = (Math.floor(Date.now() / 1000) + 30) * 1000;
		originalFetch.mockResolvedValueOnce(answer(0, 30));
		await window.fetch(BASE_URI + path);
		const { activeUntil } = get(s3Fallback);
		expect(activeUntil).toBeGreaterThan(reset);
		expect(activeUntil).toBeLessThanOrEqual(reset + 5000);
		await window.fetch(BASE_URI + path);
		expect(originalFetch).toHaveBeenLastCalledWith(S3_BASE_URI + path, undefined);
		// The minute window runs out and comes back without a word
		expect(toast).not.toHaveBeenCalled();
	});

	it('waits as long as a rejection asks for, and says so for the longer windows', async () => {
		setEndpointMode('data-spatial');
		const before = Date.now();
		originalFetch.mockResolvedValueOnce(
			answer(0, 3000, { status: 429, window: 86400, retryAfter: 3000 })
		);
		await window.fetch(BASE_URI + path);
		expect(get(s3Fallback).activeUntil).toBeGreaterThan(before + 3_000_000);
		expect(toast).toHaveBeenCalledTimes(1);
	});

	it('stays on the endpoint when a rejection is about too many requests at once', async () => {
		setEndpointMode('data-spatial');
		originalFetch.mockResolvedValueOnce(answer(250, 30, { status: 429 }));
		await window.fetch(BASE_URI + path);
		expect(get(s3Fallback).activeUntil).toBe(0);
	});

	it('offers the switch instead of making it when that is switched off', async () => {
		setEndpointMode('data-spatial');
		rateLimitOptions.set({ autoSwitch: false, notifications: true });
		originalFetch.mockResolvedValue(answer(0, 3000, { window: 86400 }));
		await window.fetch(BASE_URI + path);
		await window.fetch(BASE_URI + path);
		originalFetch.mockResolvedValue(new Response(null, { status: 200 }));
		expect(get(s3Fallback).activeUntil).toBe(0);
		// Once for the window, not once per response
		expect(toast).toHaveBeenCalledTimes(1);
	});

	it('leaves requests to other hosts alone', async () => {
		setEndpointMode('s3');
		const input = 'https://tiles.open-meteo.com/style.json';
		await window.fetch(input);
		expect(originalFetch).toHaveBeenCalledWith(input, undefined);
	});
});

describe('quotaOf', () => {
	it('reads the quota headers', () => {
		const quota = quotaOf(answer(2.5, 60, { window: 3600 }).headers);
		expect(quota).toMatchObject({ limit: 600, remaining: 2.5, windowSeconds: 3600 });
		expect(quota?.resetAt).toBeGreaterThan(Date.now());
	});

	it('has nothing to say about a response without them', () => {
		expect(quotaOf(new Headers())).toBeUndefined();
		expect(quotaOf(new Headers({ 'X-RateLimit-Limit': '600.0' }))).toBeUndefined();
	});

	it('leaves the window out where the API reports none', () => {
		const headers = answer(10, 60).headers;
		headers.delete('X-RateLimit-Window');
		expect(quotaOf(headers)?.windowSeconds).toBeUndefined();
	});
});

describe('liveQuota', () => {
	it('lasts until its window resets', () => {
		const quota = { limit: 600, remaining: 5, windowSeconds: 60, resetAt: 1000 };
		expect(liveQuota(quota, 999)).toBe(quota);
		expect(liveQuota(quota, 1000)).toBeUndefined();
		expect(liveQuota(undefined, 0)).toBeUndefined();
	});
});
