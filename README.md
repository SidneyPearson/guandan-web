# 单机掼蛋

四人单机掼蛋游戏：你与三名电脑玩家对局，对家组队。支持电脑和手机横屏游玩，无需登录，可离线运行。

## 在线游玩

- [电脑版](https://sidneypearson.github.io/guandan-web/)
- [手机横屏版](https://sidneypearson.github.io/guandan-web/mobile/)

## 主要功能

- 完整升级对局、快速一局，三档电脑难度。
- 提示、理牌、托管、记牌器和出牌记录。
- 回合倒计时、自动存档、本地战绩。
- 音效、炸弹及四大天王特效，可在设置中调整。

## 离线使用

**电脑**：下载完整项目，打开根目录的 `index.html` 即可游玩。

**手机**：用 Safari 或 Chrome 打开手机版，首次联网等待「离线已就绪」。通过浏览器菜单添加到主屏幕，再从桌面图标启动并横屏游玩。微信内建议选择「在浏览器打开」。

进度保存在当前设备的浏览器中；清除网站数据会删除存档。具体规则可在游戏内查看。

## 本地运行与打包

项目使用原生 HTML、CSS 和 JavaScript，无需安装运行依赖。

```bash
python3 -m http.server 8080
```

打开 `http://localhost:8080/` 游玩电脑版，`http://localhost:8080/mobile/` 游玩手机版。

生成包含两版的发布包：

```bash
node tools/build-dist.js
```

文件输出到 `dist/`。
