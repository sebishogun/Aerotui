/**
 * Fuzzy search hook using Fuse.js
 * Includes debouncing for performance with large datasets
 */

import Fuse from "fuse.js";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

// =============================================================================
// Debounce Utility
// =============================================================================

/**
 * Creates a debounced version of a function
 */
function debounce<T extends (...args: any[]) => void>(
	fn: T,
	delay: number,
): ((...args: Parameters<T>) => void) & { cancel: () => void } {
	let timeoutId: ReturnType<typeof setTimeout> | null = null;

	const debounced = ((...args: Parameters<T>) => {
		if (timeoutId) clearTimeout(timeoutId);
		timeoutId = setTimeout(() => fn(...args), delay);
	}) as ((...args: Parameters<T>) => void) & { cancel: () => void };

	debounced.cancel = () => {
		if (timeoutId) {
			clearTimeout(timeoutId);
			timeoutId = null;
		}
	};

	return debounced;
}

// =============================================================================
// Types
// =============================================================================

export interface SearchOptions<T> {
	/** Keys to search within objects */
	keys: (keyof T | string)[];
	/** Threshold for fuzzy matching (0 = exact, 1 = match anything) */
	threshold?: number;
	/** Whether to include match info in results */
	includeMatches?: boolean;
	/** Whether to include score in results */
	includeScore?: boolean;
	/** Maximum results to return */
	limit?: number;
	/** Minimum characters before searching */
	minMatchCharLength?: number;
	/** Debounce delay in ms (default: 150ms for performance) */
	debounceMs?: number;
}

export interface SearchResult<T> {
	item: T;
	score?: number;
	matches?: Array<{
		key?: string;
		indices: ReadonlyArray<[number, number]>;
		value?: string;
	}>;
}

// =============================================================================
// Search Hook
// =============================================================================

/**
 * Fuzzy search hook with Fuse.js
 * Includes debouncing for performance with large datasets (1000+ items)
 */
export function useSearch<T extends object>(
	items: () => T[],
	options: SearchOptions<T>,
) {
	const [query, setQuery] = createSignal("");
	// Debounced query for actual filtering (reduces CPU on each keystroke)
	const [debouncedQuery, setDebouncedQuery] = createSignal("");

	const debounceMs = options.debounceMs ?? 150; // Default 150ms debounce

	// Create debounced setter
	const debouncedSetQuery = debounce((q: string) => {
		setDebouncedQuery(q);
	}, debounceMs);

	// Cleanup on unmount
	onCleanup(() => debouncedSetQuery.cancel());

	// Wrapper that updates both immediate query and debounced query
	const handleSetQuery = (q: string) => {
		setQuery(q); // Immediate for input display
		debouncedSetQuery(q); // Debounced for filtering
	};

	// Create Fuse instance (memoized)
	const fuse = createMemo(() => {
		return new Fuse(items(), {
			keys: options.keys as string[],
			threshold: options.threshold ?? 0.3,
			includeMatches: options.includeMatches ?? true,
			includeScore: options.includeScore ?? true,
			minMatchCharLength: options.minMatchCharLength ?? 1,
			ignoreLocation: true,
			useExtendedSearch: true,
		});
	});

	// Search results (uses debounced query for filtering)
	const results = createMemo(() => {
		const q = debouncedQuery().trim();

		if (q.length === 0) {
			// Return all items when no query
			return items().map((item) => ({ item }) as SearchResult<T>);
		}

		const searchResults = fuse().search(q);
		const limited = options.limit
			? searchResults.slice(0, options.limit)
			: searchResults;

		return limited.map((result) => ({
			item: result.item,
			score: result.score,
			matches: result.matches,
		})) as SearchResult<T>[];
	});

	// Filtered items (just the items, not the full result objects)
	const filtered = createMemo(() => results().map((r) => r.item));

	// Clear search
	const clear = () => {
		setQuery("");
		setDebouncedQuery("");
		debouncedSetQuery.cancel();
	};

	// Immediately apply the pending query, skipping the debounce. Call this on Enter so a
	// fast type-then-Enter selects from the CURRENT query's results rather than the stale
	// (pre-debounce) list.
	const flush = () => {
		debouncedSetQuery.cancel();
		setDebouncedQuery(query());
	};

	// Check if currently searching (uses immediate query for responsive UI)
	const isSearching = () => query().length > 0;

	return {
		query,
		setQuery: handleSetQuery,
		results,
		filtered,
		clear,
		flush,
		isSearching,
	};
}

// =============================================================================
// Simple Filter Hook (no fuzzy matching)
// =============================================================================

export interface FilterOptions<T> {
	/** Function to get searchable text from item */
	getText: (item: T) => string;
	/** Case sensitive matching */
	caseSensitive?: boolean;
}

/**
 * Simple substring filter (no fuzzy matching)
 */
export function useFilter<T>(items: () => T[], options: FilterOptions<T>) {
	const [query, setQuery] = createSignal("");

	const filtered = createMemo(() => {
		const q = query().trim();

		if (q.length === 0) {
			return items();
		}

		const searchText = options.caseSensitive ? q : q.toLowerCase();

		return items().filter((item) => {
			const text = options.getText(item);
			const itemText = options.caseSensitive ? text : text.toLowerCase();
			return itemText.includes(searchText);
		});
	});

	const clear = () => setQuery("");
	const isFiltering = () => query().length > 0;

	return {
		query,
		setQuery,
		filtered,
		clear,
		isFiltering,
	};
}

// =============================================================================
// Highlight Matches Helper
// =============================================================================

export interface HighlightSegment {
	text: string;
	highlight: boolean;
}

/**
 * Split text into highlighted and non-highlighted segments
 */
export function highlightMatches(
	text: string,
	matches?: Array<{ indices: ReadonlyArray<[number, number]> }>,
): HighlightSegment[] {
	if (!matches || matches.length === 0) {
		return [{ text, highlight: false }];
	}

	// Flatten and sort all indices
	const allIndices: [number, number][] = [];
	for (const match of matches) {
		allIndices.push(...match.indices);
	}
	allIndices.sort((a, b) => a[0] - b[0]);

	// Merge overlapping ranges
	const merged: [number, number][] = [];
	for (const [start, end] of allIndices) {
		if (merged.length === 0 || start > merged[merged.length - 1][1] + 1) {
			merged.push([start, end]);
		} else {
			merged[merged.length - 1][1] = Math.max(
				merged[merged.length - 1][1],
				end,
			);
		}
	}

	// Build segments
	const segments: HighlightSegment[] = [];
	let lastEnd = 0;

	for (const [start, end] of merged) {
		// Non-highlighted segment before match
		if (start > lastEnd) {
			segments.push({
				text: text.slice(lastEnd, start),
				highlight: false,
			});
		}

		// Highlighted segment
		segments.push({
			text: text.slice(start, end + 1),
			highlight: true,
		});

		lastEnd = end + 1;
	}

	// Remaining non-highlighted text
	if (lastEnd < text.length) {
		segments.push({
			text: text.slice(lastEnd),
			highlight: false,
		});
	}

	return segments;
}
