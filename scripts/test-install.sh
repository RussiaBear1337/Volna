#!/usr/bin/env bash
# Run only on a fresh GitHub-hosted runner, never on a connected user's phone.
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || exit 1
api=${1:?Android API level required}
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
# Newer avdmanager and emulator versions can use different default directories.
export ANDROID_USER_HOME="$RUNNER_TEMP/volna-android"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME"
export ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
mkdir -p "$ANDROID_AVD_HOME"
image="system-images;android-${api};google_apis;x86_64"
sdkmanager "platform-tools" "emulator" "$image"
sudo chown "$USER" /dev/kvm
avdmanager create avd --name volna --package "$image" --device pixel_6 \
  --path "$ANDROID_AVD_HOME/volna.avd" <<< no
avdmanager list avd
emulator -list-avds | grep -Fx volna
export ANDROID_SERIAL=emulator-5554
emulator -avd volna -port 5554 -no-window -no-audio -no-snapshot -no-boot-anim \
  -gpu software -no-metrics > "$RUNNER_TEMP/emulator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for i in {1..180}; do
  if ! kill -0 "$pid" 2>/dev/null || [[ "$i" == 180 ]]; then
    tail -100 "$RUNNER_TEMP/emulator.log"
    exit 1
  fi
  if [[ $(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true) == 1 ]]; then break; fi
  sleep 2
done
adb emu avd name | tr -d '\r' | grep -Fx volna
[[ $(adb shell getprop ro.build.version.sdk | tr -d '\r') == "$api" ]]

adb shell svc wifi disable
adb shell svc data disable
adb install upgrade-base.apk
adb install -t offline-test.apk

instrument() {
  adb shell am instrument -w -e class "com.volna.music.OfflineTest#$1" \
    com.volna.music.test/androidx.test.runner.AndroidJUnitRunner | tee test.log
  grep -F 'OK (1 test)' test.log
}

instrument shortCodecLabels
instrument saveLike
adb install -r Volna-full.apk
adb shell pm path com.volna.music
adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN \
  -c android.intent.category.LAUNCHER com.volna.music | grep -F 'MainActivity'
instrument collectionSurvivedUpgrade
instrument saveDemoThroughFilesystemAndPlayLocalCopy
instrument castToLocalRenderer

adb shell am instrument -w -e class "com.volna.music.ExportTest" \
  com.volna.music.test/androidx.test.runner.AndroidJUnitRunner | tee test.log
grep -F 'OK (1 test)' test.log
