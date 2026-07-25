# AI Factory Calculator

Tokenomics 的 AI Factory 经济测算应用。

它把实时模型价格、推理吞吐、GPU 数量、利用率和基础设施成本组合起来，计算：

- 月度与年度收入
- GPU 小时收入和利润
- 月度与年度毛利润
- 毛利率
- 盈亏平衡利用率
- 硬件投资回收周期

## 数据来源

- 模型目录与公开单价：OpenRouter Models API
- 过去 30 天加权价格：OpenRouter Effective Pricing
- 推理吞吐与成本：用户输入的实测或经营假设

无法取得实时市场价格时，可以切换到手动售价模式。

## 本地运行

需要 Node.js `>=22.13.0`，不需要 Cloudflare 账户。

在 Finder 中打开本目录，双击 `start-local.command`。首次启动会自动安装本地依赖，准备完成后浏览器会自动打开：

<http://localhost:4173>

关闭启动脚本的终端窗口即可停止服务。`node_modules`、构建结果和运行日志均已被 Git 忽略，不会提交到仓库。

也可以在终端手动启动：

```bash
npm install
npm run dev -- --host 127.0.0.1 --port 4173
```

## 验证

```bash
npm test
npm run lint
```

## 目录

- `app/`：页面和 OpenRouter API
- `tests/`：构建后服务端渲染测试
- `worker/`、`build/`：本地开发服务器与构建集成
