#!/usr/bin/env bash
set -euo pipefail
signer="$ANDROID_HOME/build-tools/35.0.0/apksigner"
if [[ ! -x "$signer" ]]; then
  "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" 'build-tools;35.0.0'
fi

fingerprint() {
  "$signer" verify --print-certs "$1" | awk '/Signer #1 certificate SHA-256 digest:/ {print $NF}'
}

current=$(fingerprint Volna-debug.apk)
echo "Current certificate SHA-256 $current"
[[ -n "$current" && "$current" == "$(fingerprint upgrade-base.apk)" ]]
[[ "$current" == "$(fingerprint offline-test.apk)" ]]
