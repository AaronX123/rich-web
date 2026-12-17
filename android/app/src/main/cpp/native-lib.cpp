// 大富翁·局域网 —— 安卓原生壳 JNI 桥接
// 通过 nodejs-mobile 的 libnode.so 在本进程内启动 Node 服务器（server.js），
// 启动后由 WebView 访问 http://127.0.0.1:3000 运行游戏前端。

#include <jni.h>
#include <android/log.h>
#include <cstdlib>
#include <cstring>
#include <string>
#include <unistd.h>
#include <pthread.h>

// nodejs-mobile 的 libnode.so 导出 C++ 符号 node::Start(int, char**)（_ZN4node5StartEiPPc）
namespace node {
int Start(int argc, char* argv[]);
}

static const char* ADBTAG = "RichWebNode";

// ---------- 把 stdout / stderr 重定向到 logcat，方便排查安卓端启动问题 ----------
static int pipe_stdout[2];
static int pipe_stderr[2];
static pthread_t thread_stdout;
static pthread_t thread_stderr;

static void* thread_stderr_func(void*) {
  char buf[2048];
  ssize_t n;
  while ((n = read(pipe_stderr[0], buf, sizeof(buf) - 1)) > 0) {
    if (buf[n - 1] == '\n') --n;
    buf[n] = 0;
    __android_log_write(ANDROID_LOG_ERROR, ADBTAG, buf);
  }
  return 0;
}

static void* thread_stdout_func(void*) {
  char buf[2048];
  ssize_t n;
  while ((n = read(pipe_stdout[0], buf, sizeof(buf) - 1)) > 0) {
    if (buf[n - 1] == '\n') --n;
    buf[n] = 0;
    __android_log_write(ANDROID_LOG_INFO, ADBTAG, buf);
  }
  return 0;
}

static void start_redirecting_stdout_stderr() {
  setvbuf(stdout, 0, _IONBF, 0);
  pipe(pipe_stdout);
  dup2(pipe_stdout[1], STDOUT_FILENO);

  setvbuf(stderr, 0, _IONBF, 0);
  pipe(pipe_stderr);
  dup2(pipe_stderr[1], STDERR_FILENO);

  if (pthread_create(&thread_stdout, 0, thread_stdout_func, 0) == -1) return;
  pthread_detach(thread_stdout);

  if (pthread_create(&thread_stderr, 0, thread_stderr_func, 0) == -1) return;
  pthread_detach(thread_stderr);
}

extern "C"
JNIEXPORT jint JNICALL
Java_com_richweb_monopoly_NodeBridge_startNode(
    JNIEnv* env, jclass /* clazz */,
    jstring jProjectDir, jstring jScriptName, jstring jNodePath, jstring jTmpDir) {

  const char* project_dir = env->GetStringUTFChars(jProjectDir, 0);
  const char* script_name = env->GetStringUTFChars(jScriptName, 0);
  const char* node_path = env->GetStringUTFChars(jNodePath, 0);
  const char* tmp_dir = env->GetStringUTFChars(jTmpDir, 0);

  std::string project(project_dir);
  std::string scriptPath = project + "/" + script_name;

  // 让 Node 的 require() 能从工程目录与其 node_modules 解析模块
  setenv("NODE_PATH", node_path, 1);
  // os.tmpdir() 指向应用缓存目录（安卓上不可写 /tmp）
  setenv("TMPDIR", tmp_dir, 1);
  // 服务器端口固定 3000，由 Java 侧探测实际端口（若被占用 server.js 会顺延）
  setenv("PORT", "3000", 1);

  // libuv 要求所有参数位于连续内存
  const char* arg0 = "node";
  size_t total = strlen(arg0) + 1 + scriptPath.size() + 1;
  char* buffer = (char*)calloc(total, sizeof(char));
  strcpy(buffer, arg0);
  strcpy(buffer + strlen(arg0) + 1, scriptPath.c_str());
  char* argv[3];
  argv[0] = buffer;
  argv[1] = buffer + strlen(arg0) + 1;
  argv[2] = nullptr;

  int result = -1;
  if (chdir(project.c_str()) == 0) {
    start_redirecting_stdout_stderr();
    __android_log_print(ANDROID_LOG_INFO, ADBTAG, "starting node: %s (cwd=%s)", scriptPath.c_str(), project.c_str());
    result = node::Start(2, argv);
    __android_log_print(ANDROID_LOG_INFO, ADBTAG, "node exited with code %d", result);
  } else {
    __android_log_print(ANDROID_LOG_ERROR, ADBTAG, "chdir failed: %s", project.c_str());
  }

  free(buffer);
  env->ReleaseStringUTFChars(jProjectDir, project_dir);
  env->ReleaseStringUTFChars(jScriptName, script_name);
  env->ReleaseStringUTFChars(jNodePath, node_path);
  env->ReleaseStringUTFChars(jTmpDir, tmp_dir);
  return result;
}
