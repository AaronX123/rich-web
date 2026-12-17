#!/usr/bin/env bash
# 构建「大富翁·局域网」安卓 APK。
# 前置条件：JDK 17+、Android SDK（platform 36、build-tools 36.0.0、NDK 28.2.13676358、CMake 3.22.1）。
# 用法：
#   ANDROID_HOME=/path/to/android-sdk JAVA_HOME=/path/to/jdk17 ./build-apk.sh
# 产物：../dist/android/rich-web-monopoly-<abi>.apk
set -euo pipefail
cd "$(dirname "$0")"

NODEJS_MOBILE_VERSION="18.20.4"
ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$ANDROID_HOME" ] || [ ! -d "$ANDROID_HOME" ]; then
  echo "请设置 ANDROID_HOME（或 ANDROID_SDK_ROOT）指向 Android SDK 目录" >&2
  exit 1
fi
export ANDROID_HOME ANDROID_SDK_ROOT="$ANDROID_HOME"

JNI_DIR="app/src/main/jniLibs"
mkdir -p "$JNI_DIR/arm64-v8a" "$JNI_DIR/armeabi-v7a" "$JNI_DIR/x86_64" _dl

# 1) 提取 nodejs-mobile 的 libnode.so（arm64-v8a / armeabi-v7a / x86_64 模拟器）
if [ ! -f "$JNI_DIR/arm64-v8a/libnode.so" ] || [ ! -f "$JNI_DIR/armeabi-v7a/libnode.so" ] || [ ! -f "$JNI_DIR/x86_64/libnode.so" ]; then
  TGZ="_dl/nodejs-mobile-react-native-${NODEJS_MOBILE_VERSION}.tgz"
  if [ ! -f "$TGZ" ]; then
    echo "下载 nodejs-mobile ${NODEJS_MOBILE_VERSION} ..."
    curl -fL --retry 3 -o "$TGZ" \
      "https://registry.npmmirror.com/nodejs-mobile-react-native/-/nodejs-mobile-react-native-${NODEJS_MOBILE_VERSION}.tgz" \
      || curl -fL --retry 3 -o "$TGZ" \
      "https://registry.npmjs.org/nodejs-mobile-react-native/-/nodejs-mobile-react-native-${NODEJS_MOBILE_VERSION}.tgz"
  fi
  tar -xzf "$TGZ" -C _dl \
    "package/android/libnode/bin/arm64-v8a/libnode.so" \
    "package/android/libnode/bin/armeabi-v7a/libnode.so" \
    "package/android/libnode/bin/x86_64/libnode.so"
  cp "_dl/package/android/libnode/bin/arm64-v8a/libnode.so" "$JNI_DIR/arm64-v8a/libnode.so"
  cp "_dl/package/android/libnode/bin/armeabi-v7a/libnode.so" "$JNI_DIR/armeabi-v7a/libnode.so"
  cp "_dl/package/android/libnode/bin/x86_64/libnode.so" "$JNI_DIR/x86_64/libnode.so"
fi

# 2) 从 NDK 复制 libnode.so 依赖的 libc++_shared.so
NDK_DIR="$(ls -d "$ANDROID_HOME"/ndk/28.2.13676358 2>/dev/null | head -1 || true)"
if [ -z "$NDK_DIR" ]; then
  NDK_DIR="$(ls -d "$ANDROID_HOME"/ndk/* 2>/dev/null | sort -V | tail -1 || true)"
fi
if [ -n "$NDK_DIR" ]; then
  PREBUILT="$(ls -d "$NDK_DIR"/toolchains/llvm/prebuilt/* 2>/dev/null | head -1)"
  cp "$PREBUILT/sysroot/usr/lib/aarch64-linux-android/libc++_shared.so" "$JNI_DIR/arm64-v8a/" 2>/dev/null || true
  cp "$PREBUILT/sysroot/usr/lib/arm-linux-androideabi/libc++_shared.so" "$JNI_DIR/armeabi-v7a/" 2>/dev/null || true
  cp "$PREBUILT/sysroot/usr/lib/x86_64-linux-android/libc++_shared.so" "$JNI_DIR/x86_64/" 2>/dev/null || true
else
  echo "警告：未找到 NDK，若 APK 缺少 libc++_shared.so 将无法在手机上启动" >&2
fi

# 3) 同步游戏源码到 assets 并打包
GRADLE_CMD="${GRADLE_CMD:-}"
if [ -z "$GRADLE_CMD" ]; then
  if command -v gradle >/dev/null 2>&1; then
    GRADLE_CMD="gradle"
  elif [ -x "./gradlew" ]; then
    GRADLE_CMD="./gradlew"
  else
    echo "找不到 Gradle，请安装 Gradle 8.13 或设置 GRADLE_CMD" >&2
    exit 1
  fi
fi

"$GRADLE_CMD" :app:assembleDebug --no-daemon "$@"

mkdir -p ../dist/android
for apk in app/build/outputs/apk/debug/app-*-debug.apk; do
  [ -f "$apk" ] || continue
  abi="$(basename "$apk" | sed -E 's/^app-(.*)-debug\.apk$/\1/')"
  cp "$apk" "../dist/android/rich-web-monopoly-${abi}.apk"
done
ls -lh ../dist/android/
