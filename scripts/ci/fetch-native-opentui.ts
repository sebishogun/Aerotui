#!/usr/bin/env bun
// Compatibility entry point: prepare verified patched native libraries for the
// requested --target (host by default). Ordinary builds do this automatically.
// Unverified registry tarballs must never replace the corrected artifacts.
import { nativeMain } from "../native-opentui";
await nativeMain();
