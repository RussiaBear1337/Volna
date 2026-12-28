#!/usr/bin/env bash
# Run only on a fresh GitHub-hosted runner, never on a connected user's phone.
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || exit 1
api=${1:?Android API level required}
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
image="system-images;android-${api};google_apis;x86_64"
sdkmanager "platform-tools" "emulator" "$image"
sudo chown "$USER" /dev/kvm
echo no | avdmanager create avd --name volna --package "$image"
export ANDROID_SERIAL=emulator-5554
emulator -avd volna -port 5554 -no-window -no-audio -no-snapshot -no-boot-anim \
  -gpu swiftshader_indirect -no-metrics > "$RUNNER_TEMP/emulator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..180}; do
  if ! kill -0 "$pid" || [[ "$i" == 180 ]]; then
    tail -100 "$RUNNER_TEMP/emulator.log"
    exit 1
  fi
  if [[ $(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true) == 1 ]]; then break; fi
  sleep 2
done
adb install Volna-debug.apk
adb shell pm path com.volna.music
adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN \
  -c android.intent.category.LAUNCHER com.volna.music | grep -F 'MainActivity'
adb install -r Volna-debug.apk
