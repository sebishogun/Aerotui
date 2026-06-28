/**
 * Platform-aware OpenFOAM install guidance, shown in the CFD tab when no
 * install is detected. OpenFOAM is large and built from source on some distros
 * (notably Arch), so we can't bundle an installer — but we CAN route the user to
 * the right commands for their platform and point at Docker, which is the closest
 * thing to one-command on macOS/Windows.
 *
 * Pure + data-only so it's unit-tested without spawning anything; the live
 * detection reads process.platform + /etc/os-release.
 */
import { existsSync, readFileSync } from "node:fs";

/** One install step: a human label and (usually) a copy-pasteable command. */
export interface InstallStep {
	label: string;
	cmd?: string;
}

export interface InstallGuide {
	/** Human platform name, e.g. "Arch Linux", "Ubuntu / Debian", "macOS". */
	platform: string;
	/** Ordered steps to get a working OpenFOAM. */
	steps: InstallStep[];
	/** One-line caveat (build time, Docker requirement, …). */
	note?: string;
	/** Canonical download page for the authoritative instructions. */
	url: string;
}

/** The OpenFOAM.org Foundation release the bundled tutorial targets. */
const FOUNDATION_VERSION = "13";
const DOWNLOAD_URL = "https://openfoam.org/download";

/** Docker path — works on any platform with Docker installed. */
function dockerSteps(): InstallStep[] {
	return [
		{ label: "Install Docker, then use the openfoam-docker helper:" },
		{ label: `Launch the OpenFOAM ${FOUNDATION_VERSION} shell`, cmd: `openfoam${FOUNDATION_VERSION}-docker` },
		{ label: "(one-line install for the script is on the download page below)" },
	];
}

/**
 * Build the guide for an explicit platform — pure, so tests pin the copy.
 * `linuxId` is the /etc/os-release ID (e.g. "arch", "ubuntu", "fedora").
 */
export function getOpenFoamInstallGuide(
	platform: NodeJS.Platform,
	linuxId?: string,
): InstallGuide {
	if (platform === "darwin") {
		return {
			platform: "macOS",
			steps: [
				{ label: "OpenFOAM ships no native macOS binary — run it via Docker." },
				{ label: "Install Docker Desktop", cmd: "brew install --cask docker" },
				...dockerSteps(),
			],
			note: "Docker is the supported macOS path (no native build to bundle).",
			url: `${DOWNLOAD_URL}/macos`,
		};
	}

	if (platform === "win32") {
		return {
			platform: "Windows",
			steps: [
				{ label: "Easiest: install WSL2 + Ubuntu, then use the Ubuntu apt steps." },
				{ label: "Enable WSL2 with Ubuntu", cmd: "wsl --install -d Ubuntu" },
				{
					label: "Inside Ubuntu, add the repo + install",
					cmd: `sudo add-apt-repository http://dl.openfoam.org/ubuntu && sudo apt update && sudo apt -y install openfoam${FOUNDATION_VERSION}`,
				},
				{ label: "Alternative: Docker Desktop + the openfoam-docker script (see link)." },
			],
			note: "Native Windows isn't supported; WSL2 (or Docker) is the way.",
			url: `${DOWNLOAD_URL}/windows`,
		};
	}

	// Linux — branch on the distro family.
	const id = (linuxId ?? "").toLowerCase();

	if (id === "arch" || id === "manjaro" || id === "endeavouros") {
		return {
			platform: "Arch Linux",
			steps: [
				{ label: "No official binary — build from the AUR (compiles, can take a while):" },
				{ label: "Build + install", cmd: "yay -S openfoam-org" },
				{
					label: `Source the env (add to ~/.bashrc)`,
					cmd: `source /opt/OpenFOAM/OpenFOAM-${FOUNDATION_VERSION}/etc/bashrc`,
				},
				{ label: "Faster alternative — skip the compile and use Docker:" },
				...dockerSteps(),
			],
			note: "The AUR build compiles OpenFOAM from source — expect a long build.",
			url: `${DOWNLOAD_URL}/source`,
		};
	}

	if (id === "ubuntu" || id === "debian" || id === "linuxmint" || id === "pop") {
		return {
			platform: "Ubuntu / Debian",
			steps: [
				{
					label: "Add the OpenFOAM.org key",
					cmd: "sudo sh -c 'wget -O - https://dl.openfoam.org/gpg.key > /etc/apt/trusted.gpg.d/openfoam.asc'",
				},
				{ label: "Add the apt repo", cmd: "sudo add-apt-repository http://dl.openfoam.org/ubuntu" },
				{
					label: "Install",
					cmd: `sudo apt update && sudo apt -y install openfoam${FOUNDATION_VERSION}`,
				},
				{
					label: "Source the env (add to ~/.bashrc)",
					cmd: `source /opt/openfoam${FOUNDATION_VERSION}/etc/bashrc`,
				},
			],
			note: "Apt packages are prebuilt — this is the quick path.",
			url: `${DOWNLOAD_URL}/ubuntu`,
		};
	}

	if (id === "fedora" || id === "rhel" || id === "centos" || id === "rocky" || id === "almalinux") {
		return {
			platform: "Fedora / RHEL",
			steps: [
				{ label: "No first-party rpm — Docker is the simplest route:" },
				...dockerSteps(),
				{ label: "Or build from source (see link)." },
			],
			note: "No official Fedora/RHEL package; Docker avoids a source build.",
			url: `${DOWNLOAD_URL}/source`,
		};
	}

	// Unknown Linux — Docker works everywhere.
	return {
		platform: "Linux",
		steps: [
			{ label: "Use Docker (works on any distro), or build from source:" },
			...dockerSteps(),
		],
		note: "Couldn't identify your distro — Docker is the portable option.",
		url: DOWNLOAD_URL,
	};
}

/** Read the distro id from /etc/os-release (Linux only); "" if unavailable. */
export function readLinuxId(): string {
	try {
		if (!existsSync("/etc/os-release")) return "";
		const txt = readFileSync("/etc/os-release", "utf-8");
		const m = txt.match(/^ID=("?)([^"\n]+)\1/m);
		return m ? m[2].trim().toLowerCase() : "";
	} catch {
		return "";
	}
}

/** Guide for the machine we're actually running on. */
export function detectOpenFoamInstallGuide(): InstallGuide {
	return getOpenFoamInstallGuide(
		process.platform,
		process.platform === "linux" ? readLinuxId() : undefined,
	);
}
