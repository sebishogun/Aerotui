/** Immutable Syft 1.54.0 release assets; archive and executable bytes verified separately.
 * https://github.com/anchore/syft/releases/tag/v1.54.0
 * Includes upstream PR #5341 (Windows dir: file digest & POSIX path resolution fix, #5325).
 */
export const SYFT_VERSION = "1.54.0";
export const SYFT_HOSTS = {
  "linux-x64": {
    "host": "linux-x64",
    "executable": "syft",
    "size": 87204002,
    "sha256": "d46a9a61a6ae3d367f0a03748c5e9c59253e586c4388ab26ddcacebc2efa0d92",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.54.0/syft_1.54.0_linux_amd64.tar.gz",
    "archiveSize": 29217540,
    "archiveSha256": "54a87372498168b2d033e876fd41fa4e8035b872699e525a57046e1f2f09c860"
  },
  "linux-arm64": {
    "host": "linux-arm64",
    "executable": "syft",
    "size": 81068194,
    "sha256": "fced89f2b5d414b189190e083d83cf7068d4befdca483c5a4e8ed225d8e9b58e",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.54.0/syft_1.54.0_linux_arm64.tar.gz",
    "archiveSize": 26697817,
    "archiveSha256": "ee6d4566373a05b344bc6b5f1706f14419bf9338ba39ff686e247deefe9b8818"
  },
  "darwin-x64": {
    "host": "darwin-x64",
    "executable": "syft",
    "size": 90140916,
    "sha256": "4ca3d1c3cc14d47df41f841524dc2b72e0e9724005cd9ce81ea1fa9591ffe451",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.54.0/syft_1.54.0_darwin_amd64.tar.gz",
    "archiveSize": 30450520,
    "archiveSha256": "22b71725e388a4c0de385249c4bc1044f78a870f2894f34b43ba957e792145d7"
  },
  "darwin-arm64": {
    "host": "darwin-arm64",
    "executable": "syft",
    "size": 84549862,
    "sha256": "835607cdfbdbfc59335b0beadeefc47aa6aab7d3b403c11cfa65627d92a27f61",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.54.0/syft_1.54.0_darwin_arm64.tar.gz",
    "archiveSize": 27894431,
    "archiveSha256": "7e0bdad94c569fc6d5785c9a657bbae3d4c4e140ccb5eace3d0b5b6bc2b6dbcf"
  },
  "win32-x64": {
    "host": "win32-x64",
    "executable": "syft.exe",
    "size": 89237504,
    "sha256": "71bb3254c6eab5faf8c882ae04b6595d49b31245b367d4a5e029b90eca660683",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.54.0/syft_1.54.0_windows_amd64.zip",
    "archiveSize": 29834852,
    "archiveSha256": "77f4b472779058e819eec9a054753a5071a996aaa40db31a290f8b256748593f"
  }
} as const;
export type SyftHost = keyof typeof SYFT_HOSTS;
export function syftPin(platform: string = process.platform, architecture: string = process.arch) {
 const host = `${platform}-${architecture}`;
 if (!Object.hasOwn(SYFT_HOSTS, host)) throw new Error(`Unsupported Syft runner: ${host}`);
 return SYFT_HOSTS[host as SyftHost];
}
