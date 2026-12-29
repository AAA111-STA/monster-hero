# Monster Hero 遥感智能工作台

![Monster Hero 遥感智能工作台封面](docs/cover.png)

这是给 GIS、遥感和空间数据分析用的本地工作台。Windows 10/11 可以直接安装桌面版，也可以解压浏览器版用命令行打开。浏览器版和桌面版使用同一套前端、引擎、智能体服务、模型代码、插件商城和内置终端，不是精简版（发布的两个包中 engine、agent-bridge、agent-runtime、runtime、skills、mcp-servers 的文件数量和字节数完全一致）；区别只是桌面版用独立程序窗口，浏览器版在默认浏览器里打开，数据放在解压目录内。启动后先看到 Monster Hero 动画，点「进入工作台」就能用，不需要注册或登录账号。

当前版本是 `0.2.0`，属于测试阶段。仓库和安装包里都没有演示工程、预置图层或示例数据，第一次打开工作区是空的。

## 下载

到仓库的 Releases 页面下载对应文件：

| 文件 | 说明 |
| --- | --- |
| `Monster-Hero-0.2.0-Setup.exe` | Windows 桌面安装包，约 900 MB。自带 Python、Node 和依赖，不需要另外装环境。 |
| `Monster-Hero-0.2.0-Browser.zip` | Windows 免安装浏览器版，约 1.3 GB。解压后双击 `monster-hero.cmd`，会启动本地服务并用默认浏览器打开。 |

安装包目前没有做数字签名，Windows 可能提示“已保护你的电脑”。点“更多信息 → 仍要运行”即可。安装只需要一次，之后从开始菜单打开。

## 用终端打开

安装桌面版后，重新打开一个终端窗口，输入：

```powershell
monster-hero
```

就会启动工作台。安装程序会把安装目录加进当前用户的 PATH，旧终端需要重开才会生效；也可以用开始菜单里的快捷方式。

浏览器版解压后，在解压目录打开 PowerShell：

```powershell
.\monster-hero
```

或者在命令提示符里运行 `monster-hero.cmd`。第一次启动要等本地引擎就绪，窗口会自动打开；以后重复运行同一条命令只会重新打开页面，不会重复启动服务。

## 让智能体帮你安装

把下面这段发给电脑上的智能体（Codex、Claude Code、Trae、豆包等有本机终端权限的智能体）即可，完整说明见 [使用说明.md](使用说明.md)。

```text
请在我的 Windows 电脑上安装 Monster Hero 遥感智能工作台 0.2.0：
1. 从 https://github.com/AAA111-STA/monster-hero/releases/download/v0.2.0-beta.1/Monster-Hero-0.2.0-Setup.exe 下载安装包。
2. 同步下载 https://github.com/AAA111-STA/monster-hero/releases/download/v0.2.0-beta.1/Monster-Hero-0.2.0-Setup.sha256 并核对大小和 SHA-256。
3. 用 --extract 把安装包解压到 %LOCALAPPDATA%\MonsterHero\Versions\0.2.0-agent，告诉我完整路径。
4. 启动该目录下的 MonsterHero.exe。
```

## 命令行 / npx 启动 Web UI

浏览器版可以像 DeepSeek Harness 一样从命令行启动。需要 Node.js 20+：

```powershell
npx github:AAA111-STA/monster-hero web
```

终端会打印 `Monster Hero Web UI: http://127.0.0.1:5280/` 和用户数据目录 `C:\Users\你的用户名\AppData\Local\MonsterHero\Web`，按 `Ctrl+C` 停止服务。支持 `--no-open` 和 `--port 5281`。首次从 npx 运行会自动构建前端并初始化 Python 3.11 运行时；完整说明见 [使用说明.md](使用说明.md)。

## 主要功能

- 地图与图层：拖入 GeoJSON、Shapefile、GeoPackage、GeoTIFF、CSV、XLSX 等格式，查看属性表、切换底图和样式。
- 遥感处理：波段合成、指数计算、裁剪、重采样、光谱统计等，常见 GeoTIFF 可直接在本地处理。
- 数据分析：20 张模型卡片，按“数据导入 → 自变量/因变量 → 划分训练测试集 → 标准化/归一化 → 调参（固定/网格/随机/贝叶斯/Optuna）→ 10 折或自定义折数泛化评估 → 空间分块交叉验证”的顺序建模。
- 空间建模与工作流：GeoAI 流程、渔网尺度、变量识别、工作流连线。
- 制图与排版：地图制图室、分析图排版，导出 PNG/SVG。
- 工程恢复：工作目录、图层、样式、图表、工作流和未保存草稿会记在工程会话里，下次打开可以接着用。

## 数据放在哪

- Windows 桌面版的程序目录在 `C:\Users\你的用户名\AppData\Local\MonsterHero\Versions\0.2.0-安装日期-随机后缀\`（也就是 `%LOCALAPPDATA%\MonsterHero\Versions\`），每次安装一个独立目录，旧版本不会自动删除。按 Win+R 粘贴 `%LOCALAPPDATA%\MonsterHero\Versions` 可以直接打开。
- 桌面版用户数据在 `C:\Users\你的用户名\AppData\Local\MonsterHero\UserData\`。
- 浏览器版的数据在解压目录下的 `data\browser-beta`，不想保留测试记录时，退出服务后删掉这个目录即可。
- 你的数据、脚本和导出的图都保存到你打开的项目文件夹里，程序不会上传到远端。智能体、在线底图、GEE 这些功能需要联网并使用你自己的账号或密钥。

## 已知限制

- 安装包和可执行文件未签名。
- Word 保存会按段落重建文档，复杂排版、图片、表格可能丢失；PPT 目前只能改已有文字；PDF 支持旋转和批注，不能直接改正文。保存前会自动备份原文件到项目下的 `.gis_studio_backups`，重要原件请先另存一份。
- 浏览器版只监听本机 `127.0.0.1`，适合在自己的电脑上使用，不是可远程访问的网站。
- 双端 GIS 和 ArcGIS/Illustrator 联动目前只支持 Windows 本机软件。
- 三维场景需要本机有 Blender；在线智能体和底图服务取决于网络及第三方账号状态，仓库里不包含任何 API 密钥。

## 从源码运行

### Windows

需要 Python 3.11（脚本默认会找本机 Python 或 Anaconda）和 Node.js（仓库自带 `agent-runtime\node\node.exe` 时可直接用）。

```powershell
git clone https://github.com/AAA111-STA/monster-hero.git
cd monster-hero
powershell -ExecutionPolicy Bypass -File scripts\bootstrap_runtime.ps1
npm ci --prefix frontend
.\monster-hero
```

源码模式下 `.\monster-hero` 会启动 Vite 开发服务并在 `http://127.0.0.1:5280/?preview=beta` 打开页面。

## 许可

MIT License，见 [LICENSE](LICENSE)。


