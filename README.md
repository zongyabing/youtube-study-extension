# YouTube 英文精读

**v0.8.7 · 句块同步版**　｜　[下载可直接恢复的扩展包](https://github.com/zongyabing/youtube-study-extension/raw/refs/heads/main/youtube-study-extension-0.8.7.zip)　｜　[版本备份](https://github.com/zongyabing/youtube-study-extension/releases/tag/v0.8.7)

## 插件不见了，怎么找回来？

1. 先打开 Chrome，在地址栏输入 `chrome://extensions`。如果「YouTube 英文精读」还在，打开开关，点重新加载，再刷新 YouTube。如仅图标消失，在拼图菜单里将扩展固定到工具栏。
2. 如果扩展已经被移除，下载上方的扩展包并解压。把里面的 **`youtube-study-extension` 文件夹** 放在长期保留的位置，例如「文稿」里的「Chrome 扩展」。文件夹中应能直接看到 `manifest.json`。加载后请勿移动或删除该目录。
3. 回到 `chrome://extensions`，开启右上角的开发者模式，点 **加载已解压的扩展程序 / Load unpacked**，选择刚才的文件夹。
4. 刷新 [乔布斯 2005 年斯坦福演讲](https://www.youtube.com/watch?v=jiHZqamCD8c)，点 Chrome 工具栏上的 **打开 / 关闭英文精读**。看到「自动跟随」和「分色 / 素文」就是打开成功。

> **保留学习记录**　升级时先备份原目录，优先在原路径更新并点重新加载。不要先卸载。Chrome 的本地标记、校对、设置及密钥不在本仓库内，重新安装无法保证找回之前的记录。

## 常用操作

| 想做什么 | 如何操作 |
| --- | --- |
| 跟读演讲 | 在语块学习版开启自动跟随，使用「提前」「延后」微调高亮 |
| 回听一句话 | 在普通文稿点击时间戳，或使用 A/B 循环 |
| 查词与跟读 | 选词查看释义和可用的发音，内含 173 个词典录音 |
| 修正普通文稿的同步 | 按住 Option 或 Alt，点击当前听到的词 |
| 区分访谈中的两个人 | 如本机服务不可用，按 [Mac 原声分人恢复说明](native/README.md) 重新绑定扩展 ID |

## 源码和备份

浏览器代码沿用 2026 年 12 月 25 日的版本。原始 ZIP 是当时的安装包，内有历史说明，当前打开方式以本页为准。使用时无需编译。浏览器扩展与可选的本机语音服务可分别恢复。

| 文件 | 用途 |
| --- | --- |
| `manifest.json` · `background.js` · `content.js` | Chrome 权限、工具栏按钮、视频和精读面板 |
| `study.html` · `study.js` · `dialogue.js` | 文稿、句块高亮、校时、循环和说话人标注 |
| `jobs-chunks.html` · `jobs-chunks.js` | 乔布斯演讲语块学习版 |
| `quick-dictionary.js` · `library.js` · `audio/eudic/` | 内置词典、课程资料和发音 |
| `native/` | 本地说话人服务的 Python 源码、依赖版本与恢复脚本 |
| `verify.py` | 运行 `python3 verify.py`，逐文件比对原始备份。加 `--restore-audio` 可补回缺失录音 |

请保持仓库私有。课程素材、词典和语音文件仅作个人备份。第三方许可见相应许可文件。默认跟读无需 API 密钥。只有另行配置并启用金句分析时，相关片段才会发送至 OpenAI API，可能产生费用。在线词典查询会访问欧路词典。

本次快照保留了已验证的 v0.8.7。后续修改需另行提交，GitHub 不会自动同步电脑上的改动。
