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
# Render at phone dimensions instead of emulating a physical Pixel 6 at full resolution.
sed -i -E 's/^hw.lcd.width *=.*/hw.lcd.width=480/;s/^hw.lcd.height *=.*/hw.lcd.height=960/;s/^hw.lcd.density *=.*/hw.lcd.density=200/' "$ANDROID_AVD_HOME/volna.avd/config.ini"
avdmanager list avd
emulator -list-avds | grep -Fx volna
export ANDROID_SERIAL=emulator-5554
emulator -avd volna -port 5554 -no-window -no-audio -no-snapshot -no-boot-anim \
  -gpu software -cores 2 -memory 3072 -no-metrics > "$RUNNER_TEMP/emulator.log" 2>&1 &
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

# Keep the Android software GPU responsive on shared GitHub runners.
adb shell wm size 480x960
adb shell wm density 200
for setting in animator_duration_scale transition_animation_scale window_animation_scale; do
  adb shell settings put global "$setting" 0
done
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb shell svc wifi disable
adb shell svc data disable
adb install upgrade-base.apk
adb install -t offline-test.apk

failed=0
instrument() {
  local name="com.volna.music.$1"
  echo "::group::$name"
  adb logcat -c
  if ! timeout -k 5s 105s adb shell am instrument -w -e class "$name" \
      com.volna.music.test/androidx.test.runner.AndroidJUnitRunner | tee test.log ||
      ! grep -F 'OK (1 test)' test.log; then
    echo "::error::$name failed on API $api"
    timeout 10s adb logcat -d -t 160 'AndroidRuntime:E' 'TestRunner:I' 'VolnaTest:I' 'chromium:W' 'ActivityManager:W' 'ffmpeg-kit:W' '*:S' || true
    timeout 10s adb shell am force-stop com.volna.music || true
    failed=1
  fi
  echo '::endgroup::'
}

instrument 'OfflineTest#shortCodecLabels'
instrument 'OfflineTest#saveLike'
adb install -r Volna-full.apk
adb shell pm path com.volna.music
adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN \
  -c android.intent.category.LAUNCHER com.volna.music | grep -F 'MainActivity'
instrument ExportTest
instrument 'OfflineTest#castToLocalRenderer'
instrument 'OfflineTest#collectionSurvivedUpgrade'
instrument 'OfflineTest#saveDemoThroughFilesystemAndPlayLocalCopy'
exit "$failed"
