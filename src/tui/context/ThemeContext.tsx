/**
 * Theme Context Provider for SolidJS
 * Provides reactive access to theme colors throughout the app
 */

import { createContext, useContext, createSignal, type Accessor, type ParentComponent } from "solid-js";
import {
	type Theme,
	type ThemePalette,
	getTheme,
	setTheme,
	initializeTheme,
} from "../../config/theme";

// =============================================================================
// Context Types
// =============================================================================

interface ThemeContextValue {
	/** Current theme object */
	theme: Accessor<Theme>;
	/** Current color palette */
	palette: Accessor<ThemePalette>;
	/** Whether dark mode is active */
	isDark: Accessor<boolean>;
	/** Toggle between dark and light mode */
	toggle: () => void;
	/** Set specific theme mode */
	setMode: (mode: "dark" | "light") => void;
}

// =============================================================================
// Context
// =============================================================================

const ThemeContext = createContext<ThemeContextValue>();

// =============================================================================
// Provider
// =============================================================================

export const ThemeProvider: ParentComponent = (props) => {
	const [theme, setThemeSignal] = createSignal<Theme>(getTheme());

	const toggle = () => {
		const newMode = theme().mode === "dark" ? "light" : "dark";
		const newTheme = setTheme(newMode);
		setThemeSignal(newTheme);
	};

	const setModeHandler = (mode: "dark" | "light") => {
		const newTheme = setTheme(mode);
		setThemeSignal(newTheme);
	};

	const value: ThemeContextValue = {
		theme,
		palette: () => theme().palette,
		isDark: () => theme().mode === "dark",
		toggle,
		setMode: setModeHandler,
	};

	return (
		<ThemeContext.Provider value={value}>
			{props.children}
		</ThemeContext.Provider>
	);
};

// =============================================================================
// Hook
// =============================================================================

/**
 * Use theme context
 * Must be used within a ThemeProvider
 */
export function useTheme(): ThemeContextValue {
	const context = useContext(ThemeContext);
	if (!context) {
		throw new Error("useTheme must be used within a ThemeProvider");
	}
	return context;
}

/**
 * Convenience hook to get just the palette
 */
export function usePalette(): Accessor<ThemePalette> {
	return useTheme().palette;
}

// =============================================================================
// Re-export initialization for app startup
// =============================================================================

export { initializeTheme } from "../../config/theme";
