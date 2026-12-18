package com.richweb.monopoly;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;

/**
 * 大富翁·局域网 安卓版：
 * 启动时在应用进程内用 nodejs-mobile 运行完整服务器（server.js + 前端资源 + 依赖），
 * 再用 WebView 打开 http://127.0.0.1:3000 进入游戏。手机同时可作为房主开热点供其他设备加入。
 */
public class MainActivity extends Activity {
  private static final String TAG = "RichWeb";
  private static final String PROJECT_ASSET = "nodejs-project";
  private static final String PREFS = "richweb_app";
  private static final String PREF_LAST_UPDATE = "lastUpdateTime";
  private static final int[] PORTS = {3000, 3001, 3002, 3003, 3004, 3005};
  private static final Object NODE_LOCK = new Object();
  private static boolean nodeStarted = false;

  private final Handler ui = new Handler(Looper.getMainLooper());
  private WebView webView;
  private LinearLayout statusBox;
  private TextView statusText;
  private Button retryBtn;
  private LinearLayout lanPanel;
  private TextView lanUrlText;
  private Button copyLanBtn;
  private String currentLanUrl = null;
  private boolean backToastShown = false;

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    if (Build.VERSION.SDK_INT >= 21) {
      getWindow().setStatusBarColor(Color.parseColor("#141821"));
      getWindow().setNavigationBarColor(Color.parseColor("#141821"));
    }
    buildUi();
    startServerAndLoad();
    // 启动页先把好友加入地址显示出来（默认端口 3000，服务就绪后按实际端口刷新）
    updateLanInfo(PORTS[0]);
  }

  // ---------------------------------------------------------------- UI

  private int dp(int v) {
    return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
  }

  private void buildUi() {
    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(Color.parseColor("#141821"));

    webView = new WebView(this);
    webView.setVisibility(View.INVISIBLE);
    webView.setBackgroundColor(Color.parseColor("#141821"));
    FrameLayout.LayoutParams wlp = new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
    root.addView(webView, wlp);

    statusBox = new LinearLayout(this);
    statusBox.setOrientation(LinearLayout.VERTICAL);
    statusBox.setGravity(Gravity.CENTER);
    statusBox.setPadding(dp(32), dp(32), dp(32), dp(32));

    TextView title = new TextView(this);
    title.setText("大富翁 · 局域网");
    title.setTextColor(Color.parseColor("#f6c453"));
    title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
    title.setTypeface(Typeface.DEFAULT_BOLD);
    title.setGravity(Gravity.CENTER);
    statusBox.addView(title);

    statusText = new TextView(this);
    statusText.setText("正在启动游戏服务…");
    statusText.setTextColor(Color.parseColor("#cfd6e4"));
    statusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
    statusText.setGravity(Gravity.CENTER);
    LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    tlp.topMargin = dp(14);
    statusBox.addView(statusText, tlp);

    // 启动页的「好友加入地址」：醒目展示局域网 IP，可点击按钮复制
    lanPanel = new LinearLayout(this);
    lanPanel.setOrientation(LinearLayout.VERTICAL);
    lanPanel.setGravity(Gravity.CENTER);
    lanPanel.setVisibility(View.GONE);

    TextView lanLabel = new TextView(this);
    lanLabel.setText("好友加入地址（同一 Wi-Fi / 热点）");
    lanLabel.setTextColor(Color.parseColor("#cfd6e4"));
    lanLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    lanLabel.setGravity(Gravity.CENTER);
    lanPanel.addView(lanLabel);

    lanUrlText = new TextView(this);
    lanUrlText.setText("");
    lanUrlText.setTextColor(Color.parseColor("#f6c453"));
    lanUrlText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
    lanUrlText.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
    lanUrlText.setGravity(Gravity.CENTER);
    lanUrlText.setTextIsSelectable(true);
    LinearLayout.LayoutParams ullp = new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    ullp.topMargin = dp(6);
    lanPanel.addView(lanUrlText, ullp);

    copyLanBtn = new Button(this);
    copyLanBtn.setText("复制地址");
    LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    clp.topMargin = dp(8);
    lanPanel.addView(copyLanBtn, clp);
    copyLanBtn.setOnClickListener(new View.OnClickListener() {
      @Override public void onClick(View v) {
        if (currentLanUrl == null || currentLanUrl.isEmpty()) return;
        copyToClipboard(currentLanUrl);
        Toast.makeText(MainActivity.this, "已复制：" + currentLanUrl, Toast.LENGTH_SHORT).show();
      }
    });

    LinearLayout.LayoutParams lanLp = new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    lanLp.topMargin = dp(22);
    statusBox.addView(lanPanel, lanLp);

    retryBtn = new Button(this);
    retryBtn.setText("重试");
    retryBtn.setVisibility(View.GONE);
    LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    blp.topMargin = dp(20);
    statusBox.addView(retryBtn, blp);
    retryBtn.setOnClickListener(new View.OnClickListener() {
      @Override public void onClick(View v) {
        retryBtn.setVisibility(View.GONE);
        startServerAndLoad();
      }
    });

    // Android 15+（targetSdk 35+）强制全面屏，手动给状态栏/导航栏/挖孔留出内边距
    if (Build.VERSION.SDK_INT >= 30) {
      getWindow().setDecorFitsSystemWindows(false);
      root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
        @Override
        public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
          Insets bars = insets.getInsets(
              WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
          v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
          return WindowInsets.CONSUMED;
        }
      });
    }

    root.addView(statusBox, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

    setContentView(root);
    setupWebView();
  }

  private void setupWebView() {
    // 原生剪贴板桥：网页里的「复制」按钮在 WebView 中也能稳定复制
    webView.addJavascriptInterface(new HostBridge(), "AndroidHost");
    // 调试包开启 WebView 远程调试（chrome://inspect），正式包不开启
    if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
      WebView.setWebContentsDebuggingEnabled(true);
    }
    WebSettings s = webView.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setSupportZoom(false);
    s.setBuiltInZoomControls(false);
    s.setUseWideViewPort(true);
    s.setLoadWithOverviewMode(false);
    if (Build.VERSION.SDK_INT >= 21) {
      s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
    }

    webView.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, String url) {
        return !isLocalUrl(url);
      }

      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return !isLocalUrl(request.getUrl().toString());
      }

      @Override
      public void onPageFinished(WebView view, String url) {
        if (!isLocalUrl(url)) return;
        webView.setVisibility(View.VISIBLE);
        statusBox.setVisibility(View.GONE);
        webView.requestFocus();
      }

      @Override
      public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (Build.VERSION.SDK_INT >= 23 && request.isForMainFrame()) {
          showStatus("页面加载失败：" + error.getDescription() + "\n请检查服务是否正常后重试", true);
        }
      }
    });

    webView.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onConsoleMessage(ConsoleMessage cm) {
        Log.d(TAG, "web: " + cm.message() + " @" + cm.sourceId() + ":" + cm.lineNumber());
        return true;
      }
    });
  }

  private boolean isLocalUrl(String url) {
    if (url == null) return false;
    return url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:");
  }

  private void showStatus(final String text, final boolean showRetry) {
    ui.post(new Runnable() {
      @Override public void run() {
        webView.setVisibility(View.INVISIBLE);
        statusBox.setVisibility(View.VISIBLE);
        statusText.setText(text);
        retryBtn.setVisibility(showRetry ? View.VISIBLE : View.GONE);
      }
    });
  }

  private void setLoadingText(final String text) {
    ui.post(new Runnable() {
      @Override public void run() {
        statusText.setText(text);
      }
    });
  }

  // ---------------------------------------------------------------- 启动流程

  private void startServerAndLoad() {
    setLoadingText("正在启动游戏服务…");
    new Thread(new Runnable() {
      @Override public void run() {
        try {
          int port = findServerPort();
          if (port <= 0) {
            synchronized (NODE_LOCK) {
              if (!nodeStarted) {
                setLoadingText("正在准备游戏资源（首次启动稍慢）…");
                File projectDir = prepareProject();
                setLoadingText("正在启动服务…");
                startNodeProcess(projectDir);
                nodeStarted = true;
              }
            }
            long deadline = System.currentTimeMillis() + 30000;
            while (System.currentTimeMillis() < deadline) {
              port = findServerPort();
              if (port > 0) break;
              Thread.sleep(250);
            }
          }
          if (port > 0) {
            onServerReady(port);
          } else {
            showStatus("服务启动超时\n请点击重试，或退出后重新打开应用", true);
          }
        } catch (Throwable t) {
          Log.e(TAG, "startup failed", t);
          showStatus("启动失败：" + t.getMessage() + "\n请点击重试，或退出后重新打开应用", true);
        }
      }
    }, "richweb-start").start();
  }

  private void startNodeProcess(final File projectDir) {
    final String projectPath = projectDir.getAbsolutePath();
    final String nodePath = projectPath + ":" + new File(projectDir, "node_modules").getAbsolutePath();
    final String tmpDir = getCacheDir().getAbsolutePath();
    Thread t = new Thread(new Runnable() {
      @Override public void run() {
        try {
          int code = NodeBridge.startNode(projectPath, "server.js", nodePath, tmpDir);
          Log.i(TAG, "node server exited with code " + code);
        } catch (Throwable e) {
          Log.e(TAG, "node server crashed", e);
        }
      }
    }, "richweb-node");
    t.setDaemon(true);
    t.start();
  }

  private int findServerPort() {
    for (int p : PORTS) {
      if (isGameServer(p)) return p;
    }
    return 0;
  }

  private boolean isGameServer(int port) {
    HttpURLConnection conn = null;
    try {
      URL url = new URL("http://127.0.0.1:" + port + "/health");
      conn = (HttpURLConnection) url.openConnection();
      conn.setConnectTimeout(200);
      conn.setReadTimeout(400);
      conn.setUseCaches(false);
      if (conn.getResponseCode() != 200) return false;
      InputStream in = conn.getInputStream();
      BufferedReader reader = new BufferedReader(new InputStreamReader(in, "UTF-8"));
      StringBuilder sb = new StringBuilder();
      String line;
      while ((line = reader.readLine()) != null) sb.append(line);
      reader.close();
      in.close();
      return sb.indexOf("\"ok\":true") >= 0;
    } catch (Throwable ignored) {
      return false;
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  private void onServerReady(final int port) {
    final String url = "http://127.0.0.1:" + port + "/";
    setLoadingText("正在加载游戏…");
    final String lanIp = getLanIp();
    ui.post(new Runnable() {
      @Override public void run() {
        String current = webView.getUrl();
        if (current == null || !current.equals(url)) {
          webView.loadUrl(url);
        }
        String tip = "服务器已启动：" + url;
        if (lanIp != null) tip += "\n局域网地址：http://" + lanIp + ":" + port + "（其他玩家用浏览器访问）";
        Log.i(TAG, tip);
        // 不再用一闪而过的 Toast：启动页与大厅都有醒目的「好友加入地址」+ 复制按钮
        updateLanInfo(port);
      }
    });
  }

  // 读取局域网 IP 并刷新启动页上的地址展示
  private void updateLanInfo(final int port) {
    new Thread(new Runnable() {
      @Override public void run() {
        final String ip = getLanIp();
        if (ip == null) return;
        final String url = "http://" + ip + ":" + port;
        ui.post(new Runnable() {
          @Override public void run() {
            currentLanUrl = url;
            lanUrlText.setText(url);
            lanPanel.setVisibility(View.VISIBLE);
          }
        });
      }
    }, "richweb-lan").start();
  }

  // 写入系统剪贴板（网页 JS 桥与原生按钮共用）
  private void copyToClipboard(final String text) {
    if (text == null) return;
    ui.post(new Runnable() {
      @Override public void run() {
        try {
          ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
          if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("好友加入地址", text));
        } catch (Throwable t) {
          Log.w(TAG, "clipboard copy failed", t);
        }
      }
    });
  }

  // 暴露给网页的桥：window.AndroidHost.copyText(url)
  public class HostBridge {
    @JavascriptInterface
    public void copyText(String text) {
      copyToClipboard(text);
    }
  }

  // ---------------------------------------------------------------- 资源解压

  private File prepareProject() throws IOException {
    File dir = new File(getFilesDir(), PROJECT_ASSET);
    SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
    long savedUpdate = prefs.getLong(PREF_LAST_UPDATE, 0);
    long currentUpdate = 0;
    try {
      PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
      currentUpdate = pi.lastUpdateTime;
    } catch (Exception e) {
      Log.w(TAG, "package info failed", e);
    }

    boolean needCopy = !dir.exists()
        || !new File(dir, "server.js").exists()
        || savedUpdate != currentUpdate;
    if (!needCopy) return dir;

    Log.i(TAG, "extracting nodejs-project assets...");
    deleteRecursive(dir);
    if (!dir.mkdirs() && !dir.exists()) throw new IOException("无法创建资源目录");

    ArrayList<String> files = readAssetList("file.list");
    ArrayList<String> dirs = readAssetList("dir.list");
    if (!files.isEmpty()) {
      String base = getFilesDir().getAbsolutePath();
      for (String d : dirs) new File(base, d).mkdirs();
      for (String f : files) {
        if (isHiddenPath(f)) continue; // aapt2 不会打包点开头的文件
        File out = new File(base, f);
        File parent = out.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        copyAsset(f, out);
      }
    } else {
      copyAssetDir(PROJECT_ASSET, dir);
    }

    // 确保目录结构完整
    for (String d : dirs) new File(getFilesDir(), d).mkdirs();

    prefs.edit().putLong(PREF_LAST_UPDATE, currentUpdate).apply();
    Log.i(TAG, "assets extracted: " + files.size() + " files");
    return dir;
  }

  private boolean isHiddenPath(String rel) {
    String[] parts = rel.split("/");
    for (String p : parts) {
      if (p.startsWith(".")) return true;
    }
    return false;
  }

  private ArrayList<String> readAssetList(String name) {
    ArrayList<String> list = new ArrayList<String>();
    InputStream in = null;
    try {
      in = getAssets().open(name);
      BufferedReader reader = new BufferedReader(new InputStreamReader(in, "UTF-8"));
      String line;
      while ((line = reader.readLine()) != null) {
        line = line.trim();
        if (!line.isEmpty()) list.add(line);
      }
    } catch (IOException e) {
      Log.w(TAG, "asset list missing: " + name);
      return new ArrayList<String>();
    } finally {
      try { if (in != null) in.close(); } catch (IOException ignored) {}
    }
    return list;
  }

  private void copyAsset(String assetPath, File dest) throws IOException {
    InputStream in = getAssets().open(assetPath);
    OutputStream out = new FileOutputStream(dest);
    byte[] buf = new byte[32 * 1024];
    int n;
    try {
      while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    } finally {
      try { out.close(); } catch (IOException ignored) {}
      try { in.close(); } catch (IOException ignored) {}
    }
  }

  private void copyAssetDir(String assetPath, File dest) throws IOException {
    String[] children = getAssets().list(assetPath);
    if (children != null && children.length > 0) {
      if (!dest.exists()) dest.mkdirs();
      for (String c : children) copyAssetDir(assetPath + "/" + c, new File(dest, c));
    } else {
      File parent = dest.getParentFile();
      if (parent != null && !parent.exists()) parent.mkdirs();
      try {
        copyAsset(assetPath, dest);
      } catch (IOException e) {
        // 空目录
        if (!dest.exists()) dest.mkdirs();
      }
    }
  }

  private void deleteRecursive(File f) {
    if (f == null || !f.exists()) return;
    File[] children = f.listFiles();
    if (children != null) {
      for (File c : children) deleteRecursive(c);
    }
    //noinspection ResultOfMethodCallIgnored
    f.delete();
  }

  // ---------------------------------------------------------------- 局域网地址

  private String getLanIp() {
    String best = null;
    int bestScore = -1;
    try {
      Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
      if (ifaces == null) return null;
      List<NetworkInterface> list = Collections.list(ifaces);
      for (NetworkInterface ni : list) {
        if (!ni.isUp() || ni.isLoopback()) continue;
        String name = ni.getName() == null ? "" : ni.getName().toLowerCase();
        int nameScore = 0;
        if (name.contains("wlan") || name.contains("swlan") || name.contains("ap")
            || name.contains("wifi") || name.contains("eth") || name.contains("br")) {
          nameScore = 2;
        }
        if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("dummy")
            || name.startsWith("tun") || name.startsWith("p2p")) {
          continue;
        }
        for (InetAddress addr : Collections.list(ni.getInetAddresses())) {
          if (!(addr instanceof Inet4Address)) continue;
          if (addr.isLoopbackAddress() || addr.isLinkLocalAddress()) continue;
          String ip = addr.getHostAddress();
          int score = nameScore;
          if (ip.startsWith("192.168.")) score += 3;
          else if (ip.startsWith("172.")) score += 1;
          else if (ip.startsWith("10.")) score += 1;
          if (score > bestScore) {
            bestScore = score;
            best = ip;
          }
        }
      }
    } catch (Throwable ignored) {}
    return best;
  }

  // ---------------------------------------------------------------- 生命周期

  @Override
  public void onBackPressed() {
    // 返回键退到后台，保持内置服务器运行，方便继续联机
    moveTaskToBack(true);
    if (!backToastShown) {
      backToastShown = true;
      Toast.makeText(this, "游戏服务将继续在后台运行，从最近任务中划掉可退出", Toast.LENGTH_SHORT).show();
    }
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (webView != null) webView.onResume();
  }

  @Override
  protected void onPause() {
    if (webView != null) webView.onPause();
    super.onPause();
  }
}
