package com.richweb.monopoly;

/** 加载 nodejs-mobile 原生库并启动内置 Node 服务器。 */
final class NodeBridge {
  static {
    System.loadLibrary("node");
    System.loadLibrary("native-lib");
  }

  /**
   * 在本线程内阻塞运行 Node（server.js 会启动 HTTP + Socket.IO 服务）。
   * 需要放在后台线程调用。
   *
   * @param projectDir 解压到应用内部存储的 nodejs-project 目录
   * @param scriptName 入口脚本名（server.js）
   * @param nodePath   NODE_PATH，工程目录与 node_modules
   * @param tmpDir     可写的临时目录（缓存目录）
   * @return Node 进程退出码
   */
  static native int startNode(String projectDir, String scriptName, String nodePath, String tmpDir);

  private NodeBridge() {}
}
