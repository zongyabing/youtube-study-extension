# 在 Mac 上恢复原声分人

普通跟读、词典和乔布斯语块稿可以直接使用。只有在「原声」不可用、重装系统或扩展 ID 变化时，才需要恢复这个服务。本工具仅针对 macOS 的 Google Chrome。

1. 加载浏览器扩展，在 `chrome://extensions` 找到「YouTube 英文精读」，打开开发者模式，复制 32 位扩展 ID。
2. 下载本仓库 [v0.8.7 发布页](https://github.com/zongyabing/youtube-study-extension/releases/tag/v0.8.7) 的 `speaker-models-0.8.7.zip`，放在「下载」文件夹，无需解压。保留仓库源码中的 `native` 目录。
3. 使用 Python 3.12，在终端进入 `native` 目录，然后执行以下命令。输入提示出现时，只粘贴本扩展的 ID。

```sh
VENV="$HOME/Library/Application Support/YouTubeStudySpeaker/venv"
python3.12 -m venv "$VENV"
"$VENV/bin/python" -m pip install -r requirements.txt
echo '请粘贴本扩展的 32 位 ID，再按回车'
read -r EXT_ID
"$VENV/bin/python" install_macos.py "$EXT_ID" "$HOME/Downloads/speaker-models-0.8.7.zip"
```

安装器先校验两个模型并启动测试，成功后才会将服务注册到当前用户的 Chrome。附加 `--check` 可以只测试。程序只允许指定的扩展 ID 访问本机服务。旧注册文件保存在同目录的带时间戳的 `.bak` 文件中，原服务目录不变。保留上述虚拟环境。需要回退时，将备份复制回 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.zong.study_whisper.json`，再刷新视频。

4. 刷新普通双人访谈视频，展开精读并播放一段，查看「原声」标记。专门编校的课程可能会沿用原有标注。若刚换了安装路径，请重新核对 ID。

## 组件和范围

- `host.py` 是原本机入口。安装器只修改安装副本里允许访问的扩展 ID。`voice_host.py` 接收视频音频片段，`voice_engine.py` 在本机按 A、B 两种主要声音分组。倍速补偿可使用已有的 `/opt/homebrew/bin/ffmpeg`。
- 模型来自 k2-fsa/sherpa-onnx 发布的 pyannote segmentation 3.0 和 3D-Speaker CAM++。模型包附分段模型许可，仅供个人备份。Python 依赖与原机版本一致。
- 原入口另有旧版整段转写路径，当前扩展只发送 `speakers` 请求。本次不包含旧版的 Whisper 权重、下载工具、转写缓存或浏览器存储。
