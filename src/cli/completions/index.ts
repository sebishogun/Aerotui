/**
 * Shell completion command handler for AeroTUI CLI
 *
 * Usage:
 *   aerotui completion              # Output completion for detected shell
 *   aerotui completion --shell bash # Output bash completion
 *   aerotui completion install      # Install to shell config
 */

import { generateBashCompletion } from "./bash";
import { generateZshCompletion } from "./zsh";
import { generateFishCompletion } from "./fish";
import { generatePowerShellCompletion } from "./powershell";
import { existsSync, mkdirSync, appendFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";

type Shell = "bash" | "zsh" | "fish" | "powershell";

/**
 * Detect the current shell from environment
 */
function detectShell(): Shell {
	// Check PowerShell (Windows or cross-platform)
	if (process.env.PSModulePath || process.env.POWERSHELL_DISTRIBUTION_CHANNEL) {
		return "powershell";
	}

	// Check Fish
	if (process.env.FISH_VERSION) {
		return "fish";
	}

	// Check SHELL environment variable
	const shell = process.env.SHELL || "";
	if (shell.includes("zsh")) {
		return "zsh";
	}
	if (shell.includes("fish")) {
		return "fish";
	}

	// Default to bash
	return "bash";
}

/**
 * Generate completion script for the specified shell
 */
function generateCompletion(shell: Shell): string {
	switch (shell) {
		case "bash":
			return generateBashCompletion();
		case "zsh":
			return generateZshCompletion();
		case "fish":
			return generateFishCompletion();
		case "powershell":
			return generatePowerShellCompletion();
		default:
			throw new Error(`Unknown shell: ${shell}`);
	}
}

/**
 * Get installation path for completions
 */
function getInstallPath(shell: Shell): { path: string; needsSource: boolean } {
	const home = homedir();
	const platform = process.platform;

	switch (shell) {
		case "bash": {
			// Linux: ~/.local/share/bash-completion/completions/
			// macOS: /usr/local/etc/bash_completion.d/ (Homebrew) or ~/.bash_completion
			if (platform === "darwin") {
				const homebrewPath = "/usr/local/etc/bash_completion.d/aerotui";
				if (existsSync("/usr/local/etc/bash_completion.d")) {
					return { path: homebrewPath, needsSource: false };
				}
				return { path: join(home, ".bash_completion"), needsSource: true };
			}
			const linuxPath = join(home, ".local/share/bash-completion/completions");
			return { path: join(linuxPath, "aerotui"), needsSource: false };
		}
		case "zsh": {
			// ~/.zsh/completions/_aerotui
			const zshPath = join(home, ".zsh/completions");
			return { path: join(zshPath, "_aerotui"), needsSource: false };
		}
		case "fish": {
			// ~/.config/fish/completions/aerotui.fish
			const fishPath = join(home, ".config/fish/completions");
			return { path: join(fishPath, "aerotui.fish"), needsSource: false };
		}
		case "powershell": {
			// Add to $PROFILE
			const profilePath =
				process.env.USERPROFILE
					? join(
							process.env.USERPROFILE,
							"Documents/PowerShell/Microsoft.PowerShell_profile.ps1",
						)
					: join(home, ".config/powershell/Microsoft.PowerShell_profile.ps1");
			return { path: profilePath, needsSource: true };
		}
		default:
			throw new Error(`Unknown shell: ${shell}`);
	}
}

/**
 * Install completion script to shell config
 */
async function installCompletion(shell: Shell): Promise<void> {
	const completion = generateCompletion(shell);
	const { path, needsSource } = getInstallPath(shell);
	const dir = join(path, "..");

	try {
		// Create directory if it doesn't exist
		if (!existsSync(dir)) {
			mkdirSync(dir, { recursive: true });
			console.log(`Created directory: ${dir}`);
		}

		if (needsSource) {
			// For PowerShell and bash ~/.bash_completion, append to existing file
			if (shell === "powershell") {
				// Check if already installed
				if (existsSync(path)) {
					const content = await Bun.file(path).text();
					if (content.includes("# PowerShell completion for aerotui")) {
						console.log(`Completion already installed in ${path}`);
						console.log("Restart PowerShell to enable completions.");
						return;
					}
				}
				appendFileSync(path, "\n" + completion);
			} else {
				// Bash fallback - append to .bash_completion, but skip if already present
				// (re-running install otherwise stacked duplicate blocks on macOS).
				if (existsSync(path)) {
					const content = await Bun.file(path).text();
					if (content.includes("# Bash completion for aerotui")) {
						console.log(`Completion already installed in ${path}`);
						console.log("Restart your shell (or source it) to refresh completions.");
						return;
					}
				}
				appendFileSync(path, "\n" + completion);
			}
		} else {
			// Write as standalone file
			writeFileSync(path, completion);
		}

		console.log(`Completion installed to: ${path}`);

		// Shell-specific instructions
		switch (shell) {
			case "bash":
				console.log("\nTo enable completions, run:");
				console.log(`  source ${path}`);
				console.log("\nOr add to your ~/.bashrc:");
				console.log(`  source ${path}`);
				break;
			case "zsh":
				console.log("\nTo enable completions, add to your ~/.zshrc:");
				console.log(`  fpath=(~/.zsh/completions $fpath)`);
				console.log(`  autoload -Uz compinit && compinit`);
				console.log("\nThen restart your shell or run: source ~/.zshrc");
				break;
			case "fish":
				console.log("\nCompletions will be available in new Fish sessions.");
				console.log("Or run: source " + path);
				break;
			case "powershell":
				console.log("\nCompletions will be available in new PowerShell sessions.");
				console.log("Or run: . $PROFILE");
				break;
		}
	} catch (error) {
		console.error(`Failed to install completion: ${error}`);
		process.exit(1);
	}
}

/**
 * Handle the completion command
 */
export async function handleCompletion(
	subcommand: string | undefined,
	shellOption: string | undefined,
): Promise<void> {
	const shell = (shellOption as Shell) || detectShell();

	// Validate shell
	if (!["bash", "zsh", "fish", "powershell"].includes(shell)) {
		console.error(
			`Unknown shell: ${shell}. Supported: bash, zsh, fish, powershell`,
		);
		process.exit(1);
	}

	if (subcommand === "install") {
		await installCompletion(shell);
	} else {
		// Output completion script to stdout
		console.log(generateCompletion(shell));
	}
}
