cmake_minimum_required(VERSION 3.22.1)
project("richweb-node")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(native-lib SHARED native-lib.cpp)

# libnode.so 由 android/build-apk.sh 从 nodejs-mobile 18.20.4 提取到 jniLibs/<abi>/
add_library(node SHARED IMPORTED)
set_target_properties(node PROPERTIES
    IMPORTED_LOCATION "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libnode.so")

target_link_libraries(native-lib node log)
