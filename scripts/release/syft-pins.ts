/** Immutable Syft 1.51.0 release assets; archive and executable bytes verified separately.
 * https://github.com/anchore/syft/releases/tag/v1.51.0
 * Non-Linux-x64 tool execution still requires matching-host acceptance.
 */
export const SYFT_VERSION = "1.51.0";
export const SYFT_HOSTS = {
  "linux-x64": {
    "host": "linux-x64",
    "executable": "syft",
    "size": 86278306,
    "sha256": "5a8b71e94f4607973145f02e27e01d50b9f7c7bc41e38d40b39606ad138b43b5",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.51.0/syft_1.51.0_linux_amd64.tar.gz",
    "archiveSize": 28743977,
    "archiveSha256": "2a2e837a2c8d59ec9af5472ee22d3b04ee463c4e44476ecf993fd1e5ab6ebc7f"
  },
  "linux-arm64": {
    "host": "linux-arm64",
    "executable": "syft",
    "size": 80150690,
    "sha256": "e1e854c616a9bf054a1ee9fe260da91725a3191bf1624bc5783aac482c877ff8",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.51.0/syft_1.51.0_linux_arm64.tar.gz",
    "archiveSize": 26261269,
    "archiveSha256": "6c0466811541ea03add5213a60a1562f0851e4c0b0ecfdee1a694a9455285900"
  },
  "darwin-x64": {
    "host": "darwin-x64",
    "executable": "syft",
    "size": 89268644,
    "sha256": "e9941e46532f53ccca9c431175a95ee781a7437e426ec61bff16fd3b27c65a20",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.51.0/syft_1.51.0_darwin_amd64.tar.gz",
    "archiveSize": 30017290,
    "archiveSha256": "cddf9a044145caf0a1a3194d00d1dd51a1666f4814f2919cdb4768a0c062ad95"
  },
  "darwin-arm64": {
    "host": "darwin-arm64",
    "executable": "syft",
    "size": 83645830,
    "sha256": "b1147cee2d7f49d6ea58d9c95b24734985a4cc208fdd3f0f0f1ff950622f0252",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.51.0/syft_1.51.0_darwin_arm64.tar.gz",
    "archiveSize": 27498100,
    "archiveSha256": "4f37f4c7fefce0a68e4cf71ba3f5f9829a99e65d89b29f7ee41b8c2c10ea8c59"
  },
  "win32-x64": {
    "host": "win32-x64",
    "executable": "syft.exe",
    "size": 88455680,
    "sha256": "75adfff66c266adac51fe8addeca97702f82b4d822d02bf70b79f556c84d3a46",
    "archiveUrl": "https://github.com/anchore/syft/releases/download/v1.51.0/syft_1.51.0_windows_amd64.zip",
    "archiveSize": 29438342,
    "archiveSha256": "fc5ffaeffb993576ece9c791da5a688fb2c8969a1479bbfe58583672c64da336"
  }
} as const;
export type SyftHost = keyof typeof SYFT_HOSTS;
export function syftPin(platform: string = process.platform, architecture: string = process.arch) {
 const host = `${platform}-${architecture}`;
 if (!Object.hasOwn(SYFT_HOSTS, host)) throw new Error(`Unsupported Syft runner: ${host}`);
 return SYFT_HOSTS[host as SyftHost];
}
