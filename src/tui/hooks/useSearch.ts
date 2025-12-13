/**
 * Fuzzy search hook using Fuse.js
 */

import { createSignal, createMemo, createEffect } from 'solid-js';
import Fuse from 'fuse.js';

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
 */
export function useSearch<T extends object>(
  items: () => T[],
  options: SearchOptions<T>
) {
  const [query, setQuery] = createSignal('');
  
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
  
  // Search results
  const results = createMemo(() => {
    const q = query().trim();
    
    if (q.length === 0) {
      // Return all items when no query
      return items().map(item => ({ item } as SearchResult<T>));
    }
    
    const searchResults = fuse().search(q);
    const limited = options.limit 
      ? searchResults.slice(0, options.limit)
      : searchResults;
    
    return limited.map(result => ({
      item: result.item,
      score: result.score,
      matches: result.matches,
    })) as SearchResult<T>[];
  });
  
  // Filtered items (just the items, not the full result objects)
  const filtered = createMemo(() => results().map(r => r.item));
  
  // Clear search
  const clear = () => setQuery('');
  
  // Check if currently searching
  const isSearching = () => query().length > 0;
  
  return {
    query,
    setQuery,
    results,
    filtered,
    clear,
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
export function useFilter<T>(
  items: () => T[],
  options: FilterOptions<T>
) {
  const [query, setQuery] = createSignal('');
  
  const filtered = createMemo(() => {
    const q = query().trim();
    
    if (q.length === 0) {
      return items();
    }
    
    const searchText = options.caseSensitive ? q : q.toLowerCase();
    
    return items().filter(item => {
      const text = options.getText(item);
      const itemText = options.caseSensitive ? text : text.toLowerCase();
      return itemText.includes(searchText);
    });
  });
  
  const clear = () => setQuery('');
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
  matches?: Array<{ indices: ReadonlyArray<[number, number]> }>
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
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], end);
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
