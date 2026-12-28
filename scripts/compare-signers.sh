#!/usr/bin/env bash
# Diagnostic only. Older artifacts may have expired or used a different debug key.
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
if ! runs=$(gh run list --workflow build-apk.yml --branch main --status success --limit 2 \
  --json databaseId --jq '.[].databaseId'); then
  echo '::notice::No build history available for certificate comparison.'
  exit 0
fi
history=()
for run in $runs; do
  dir="$RUNNER_TEMP/volna-$run"
  if gh run download "$run" -n Volna-debug -D "$dir" && [[ -f "$dir/Volna-debug.apk" ]]; then
    previous=$(fingerprint "$dir/Volna-debug.apk")
    history+=("$dir/Volna-debug.apk")
    echo "Build $run certificate SHA-256 $previous"
    if [[ "$previous" != "$current" ]]; then
      echo "::warning::Build $run uses a different signing key. Android cannot install this APK over that build."
    fi
  else
    echo "::notice::Build $run has no downloadable APK."
  fi
done
if [[ ${#history[@]} == 2 ]]; then
  echo "OLDER_APK=${history[1]}" >> "$GITHUB_ENV"
  echo "NEWER_APK=${history[0]}" >> "$GITHUB_ENV"
fi
